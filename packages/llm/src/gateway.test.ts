import { modelRoles } from '@teach/db';
import { promptRoles } from '@teach/prompts';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MAX_REPAIR_ROUNDS, createGateway } from './gateway';
import { memoryStore, stubProvider } from './testing';
import { ProviderError, type ModelResponse } from './types';

const answer = z.object({ title: z.string(), points: z.number().int() });
const prompt = { id: 'test.answer', version: 3 };
const course = '0197a0a0-0000-7000-8000-0000000000c1';
const user = '0197a0a0-0000-7000-8000-0000000000a1';

const reply = (text: string, inputTokens = 100, outputTokens = 50): ModelResponse => ({
	text,
	usage: { inputTokens, outputTokens },
	finishReason: 'stop'
});
const good = JSON.stringify({ title: 'Limits', points: 3 });

function setup(
	script: Parameters<typeof stubProvider>[0],
	options: Parameters<typeof memoryStore>[0] = { slots: { author: {} } }
) {
	const store = memoryStore(options);
	const provider = stubProvider(script);
	const gateway = createGateway({
		store,
		adapterFor: () => provider,
		now: () => new Date('2026-11-15T10:00:00Z')
	});
	return { store, provider, gateway };
}

const ask = (gateway: ReturnType<typeof createGateway>, extra: object = {}) =>
	gateway.generateObject({
		role: 'author',
		prompt,
		schema: answer,
		system: 'Write a title.',
		messages: [{ role: 'user', content: 'The secret exam text is: pelican' }],
		context: { userId: user, courseId: course, entityKind: 'template', entityId: 't1' },
		...extra
	});

describe('the roles', () => {
	it('are the same in the database and in the prompts package', () => {
		expect([...promptRoles]).toEqual([...modelRoles]);
	});
});

describe('structured output with bounded repair', () => {
	it('returns the value at once when the first answer fits', async () => {
		const { gateway, provider, store } = setup(() => reply(good));
		const result = await ask(gateway);
		expect(result).toMatchObject({
			ok: true,
			value: { title: 'Limits', points: 3 },
			repairRounds: 0
		});
		expect(provider.requests).toHaveLength(1);
		expect(provider.requests[0]?.jsonSchema?.name).toBe('test_answer');
		expect(provider.requests[0]?.jsonSchema?.schema).not.toHaveProperty('$schema');
		expect(store.calls).toHaveLength(1);
	});

	it('repairs a malformed answer in one round, telling the model what was wrong', async () => {
		const { gateway, provider } = setup((_, call) =>
			reply(call === 1 ? '{"title": "Limits", "points": "three"}' : good)
		);
		const result = await ask(gateway);
		expect(result).toMatchObject({ ok: true, repairRounds: 1, value: { points: 3 } });
		expect(provider.requests).toHaveLength(2);
		const second = provider.requests[1]!.messages;
		expect(second.map((message) => message.role)).toEqual(['user', 'assistant', 'user']);
		expect(second[2]?.content).toContain('points');
		// Usage of both rounds is counted.
		expect((result as { usage: unknown }).usage).toEqual({ inputTokens: 200, outputTokens: 100 });
	});

	it('repairs in two rounds, and accepts JSON in a code fence', async () => {
		const { gateway, provider } = setup((_, call) =>
			reply(
				call === 1
					? 'Sure! Here you go'
					: call === 2
						? '{"title": 1}'
						: '```json\n' + good + '\n```'
			)
		);
		const result = await ask(gateway);
		expect(result).toMatchObject({ ok: true, repairRounds: 2 });
		expect(provider.requests).toHaveLength(3);
	});

	it('fails cleanly after two repair rounds: three requests, never a fourth', async () => {
		const { gateway, provider, store } = setup(() => reply('{"title": 5}'));
		const result = await ask(gateway);
		expect(MAX_REPAIR_ROUNDS).toBe(2);
		expect(provider.requests).toHaveLength(3);
		expect(result).toMatchObject({ ok: false, reason: 'invalid_output', repairRounds: 2 });
		if (!result.ok && result.reason === 'invalid_output') {
			expect(result.issues.join(' ')).toMatch(/title/);
			expect(result.issues.join(' ')).toMatch(/points/);
		}
		expect(store.calls).toHaveLength(1);
		expect(store.calls[0]).toMatchObject({
			status: 'invalid_output',
			repairRounds: 2,
			inputTokens: 300
		});
	});

	it('does not repair a reply that was cut off by the token limit more than the bound either', async () => {
		const { gateway, provider } = setup(() => ({
			...reply('{"title": "Lim'),
			finishReason: 'length'
		}));
		const result = await ask(gateway);
		expect(result).toMatchObject({ ok: false, reason: 'invalid_output' });
		expect(provider.requests).toHaveLength(3);
	});

	it('sends a cut-off request again with twice the room, without the cut text', async () => {
		const { gateway, provider } = setup((_, call) =>
			call === 1 ? { ...reply(''), finishReason: 'length' } : reply(good)
		);
		const result = await ask(gateway);
		expect(result).toMatchObject({ ok: true, repairRounds: 1 });
		expect(provider.requests.map((request) => request.maxTokens)).toEqual([16_384, 32_768]);
		expect(provider.requests[1]!.messages.map((message) => message.role)).toEqual(['user']);
	});

	it('passes the reasoning effort of the slot to the provider', async () => {
		const { gateway, provider } = setup(() => reply(good), {
			slots: { author: { params: { reasoningEffort: 'none' } } }
		});
		await ask(gateway);
		expect(provider.requests[0]?.reasoningEffort).toBe('none');
	});

	it('allows fewer rounds, never more', async () => {
		const none = setup(() => reply('nope'));
		await ask(none.gateway, { maxRepairRounds: 0 });
		expect(none.provider.requests).toHaveLength(1);
		const many = setup(() => reply('nope'));
		await ask(many.gateway, { maxRepairRounds: 50 });
		expect(many.provider.requests).toHaveLength(3);
	});
});

describe('the budget', () => {
	it('lets calls through until the spending reaches the limit, then returns a typed reason and sends nothing', async () => {
		// 100 in + 50 out at 2 and 10 dollars per million: 200 + 500 = 700 micro dollars per call.
		const slots = {
			author: { params: { schema_version: 1, price: { inputPerMTok: 2, outputPerMTok: 10 } } }
		};
		const { gateway, provider, store } = setup(() => reply(good), {
			slots,
			budgets: [{ scope: 'instance', scopeId: null, limitMicroUsd: 1_000 }]
		});

		expect(await ask(gateway)).toMatchObject({ ok: true, costMicroUsd: 700, priced: true });
		expect(await ask(gateway)).toMatchObject({ ok: true });
		const blocked = await ask(gateway);
		expect(blocked).toMatchObject({
			ok: false,
			reason: 'budget_reached',
			scope: 'instance',
			limitMicroUsd: 1_000,
			spentMicroUsd: 1_400
		});
		expect(provider.requests).toHaveLength(2);
		expect(store.calls.map((call) => call.status)).toEqual(['ok', 'ok', 'budget_reached']);
		expect(store.calls[2]).toMatchObject({ costMicroUsd: 0, errorCode: 'budget_instance' });
	});

	it('applies the budget of the course and of the person, and ignores those of others', async () => {
		const slots = {
			author: { params: { schema_version: 1, price: { inputPerMTok: 2, outputPerMTok: 10 } } }
		};
		const other = '0197a0a0-0000-7000-8000-0000000000ff';
		const { gateway } = setup(() => reply(good), {
			slots,
			budgets: [
				{ scope: 'course', scopeId: other, limitMicroUsd: 0 },
				{ scope: 'user', scopeId: user, limitMicroUsd: 700 }
			]
		});
		expect(await ask(gateway)).toMatchObject({ ok: true });
		expect(await ask(gateway)).toMatchObject({
			ok: false,
			reason: 'budget_reached',
			scope: 'user'
		});
		expect(await ask(gateway, { context: { userId: other } })).toMatchObject({ ok: true });
	});

	it('stops a repair when the round that just ran used up the budget, and keeps what it cost', async () => {
		const slots = {
			author: { params: { schema_version: 1, price: { inputPerMTok: 2, outputPerMTok: 10 } } }
		};
		const { gateway, provider, store } = setup(() => reply('{"title": 5}'), {
			slots,
			budgets: [{ scope: 'instance', scopeId: null, limitMicroUsd: 500 }]
		});
		const result = await ask(gateway);
		// The first round costs 700 of 500, so the repair is not sent.
		expect(provider.requests).toHaveLength(1);
		expect(result).toMatchObject({ ok: false, reason: 'budget_reached', spentMicroUsd: 700 });
		expect(store.calls).toHaveLength(1);
		expect(store.calls[0]).toMatchObject({ status: 'budget_reached', costMicroUsd: 700 });
	});

	it('blocks everything with a limit of zero', async () => {
		const { gateway, provider } = setup(() => reply(good), {
			slots: { author: {} },
			budgets: [{ scope: 'instance', scopeId: null, limitMicroUsd: 0 }]
		});
		expect(await ask(gateway)).toMatchObject({ ok: false, reason: 'budget_reached' });
		expect(provider.requests).toHaveLength(0);
	});
});

describe('slots and failures', () => {
	it('returns typed reasons for a missing or disabled slot and for bad parameters', async () => {
		const missing = setup(() => reply(good), { slots: {} });
		expect(await ask(missing.gateway)).toMatchObject({ ok: false, reason: 'slot_unconfigured' });
		expect(missing.store.calls).toHaveLength(0);

		const disabled = setup(() => reply(good), { slots: { author: { enabled: false } } });
		expect(await ask(disabled.gateway)).toMatchObject({ ok: false, reason: 'provider_disabled' });

		const bad = setup(() => reply(good), { slots: { author: { params: { temperature: 9 } } } });
		expect(await ask(bad.gateway)).toMatchObject({ ok: false, reason: 'slot_misconfigured' });
	});

	it('turns a provider failure into a result and a log row, without the key', async () => {
		const { gateway, store } = setup(() => new ProviderError('rate_limited', 429));
		const result = await ask(gateway);
		expect(result).toMatchObject({
			ok: false,
			reason: 'provider_error',
			code: 'rate_limited',
			status: 429
		});
		expect(store.calls[0]).toMatchObject({ status: 'error', errorCode: 'rate_limited' });
		expect(JSON.stringify(result)).not.toContain('sk-test-secret');
	});

	it('writes what the brief asks for to the log, and no prompt text or key', async () => {
		const { gateway, store } = setup(() => reply(good, 1_000_000, 0), {
			slots: {
				author: { params: { schema_version: 1, price: { inputPerMTok: 3, outputPerMTok: 15 } } }
			}
		});
		await ask(gateway, {
			jobRunId: undefined,
			context: {
				userId: user,
				courseId: course,
				jobRunId: course,
				entityKind: 'template',
				entityId: 't1'
			}
		});
		expect(store.calls[0]).toMatchObject({
			role: 'author',
			model: 'stub-model',
			promptId: 'test.answer',
			promptVersion: 3,
			inputTokens: 1_000_000,
			outputTokens: 0,
			costMicroUsd: 3_000_000,
			status: 'ok',
			userId: user,
			courseId: course,
			entityKind: 'template',
			entityId: 't1'
		});
		expect(store.calls[0]?.latencyMs).toBeGreaterThanOrEqual(0);
		const logged = JSON.stringify(store.calls);
		expect(logged).not.toContain('pelican');
		expect(logged).not.toContain('Write a title');
		expect(logged).not.toContain('sk-test-secret');
	});

	it('keeps a paid answer when the log cannot be written', async () => {
		const store = memoryStore({ slots: { author: {} } });
		store.record = () => Promise.reject(new Error('database down'));
		const errors: unknown[] = [];
		const gateway = createGateway({
			store,
			adapterFor: () => stubProvider(() => reply(good)),
			onLogError: (error) => errors.push(error)
		});
		expect(await ask(gateway)).toMatchObject({ ok: true, callId: undefined });
		expect(errors).toHaveLength(1);
	});

	it('answers an aborted call with a typed reason', async () => {
		const { gateway, provider } = setup(() => reply(good));
		const controller = new AbortController();
		controller.abort();
		expect(await ask(gateway, { signal: controller.signal })).toMatchObject({
			ok: false,
			reason: 'aborted'
		});
		expect(provider.requests).toHaveLength(0);
	});
});

describe('text and streams', () => {
	it('generates plain text and logs it', async () => {
		const { gateway, store } = setup(() => reply('A hint'));
		const result = await gateway.generateText({
			role: 'author',
			prompt,
			messages: [{ role: 'user', content: 'hint?' }]
		});
		expect(result).toMatchObject({ ok: true, text: 'A hint' });
		expect(store.calls).toHaveLength(1);
	});

	it('streams, and logs the call when the stream ends', async () => {
		const { gateway, store } = setup(() => reply('Think about the limit.', 40, 6));
		const result = await gateway.streamText({
			role: 'author',
			prompt,
			messages: [{ role: 'user', content: 'hint?' }]
		});
		if (!result.ok) throw new Error('expected a stream');
		let text = '';
		for await (const part of result.text) text += part;
		const finished = await result.finished;
		expect(text).toBe('Think about the limit.');
		expect(finished.status).toBe('ok');
		expect(store.calls).toEqual([
			expect.objectContaining({ status: 'ok', inputTokens: 40, outputTokens: 6 })
		]);
	});

	it('does not start a stream when the budget is reached', async () => {
		const { gateway, provider } = setup(() => reply('x'), {
			slots: { author: {} },
			budgets: [{ scope: 'instance', scopeId: null, limitMicroUsd: 0 }]
		});
		const result = await gateway.streamText({
			role: 'author',
			prompt,
			messages: [{ role: 'user', content: 'hint?' }]
		});
		expect(result).toMatchObject({ ok: false, failure: { reason: 'budget_reached' } });
		expect(provider.requests).toHaveLength(0);
	});

	it('logs a stream that fails midway as an error and rethrows a provider error', async () => {
		const { gateway, store } = setup(() => new ProviderError('server_error', 500));
		const result = await gateway.streamText({
			role: 'author',
			prompt,
			messages: [{ role: 'user', content: 'x' }]
		});
		if (!result.ok) throw new Error('expected a stream');
		await expect(
			(async () => {
				for await (const part of result.text) void part;
			})()
		).rejects.toBeInstanceOf(ProviderError);
		expect((await result.finished).status).toBe('error');
		expect(store.calls[0]).toMatchObject({ status: 'error', errorCode: 'server_error' });
	});
});
