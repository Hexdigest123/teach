import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AnthropicBatch } from './batch/anthropic';
import { MistralBatch } from './batch/mistral';
import { requestHash, stableJson } from './batch/requests';
import { BatchWaitInterrupted } from './batch/transport';
import { createGateway } from './gateway';
import {
	memoryRequestStore,
	memoryStore,
	startMockProvider,
	stubBatchApi,
	stubProvider,
	type MockProvider
} from './testing';
import {
	ProviderError,
	type ModelRequest,
	type ModelResponse,
	type ProviderAdapter
} from './types';

const http = { fetch: (url: string, init?: RequestInit) => fetch(url, init), timeoutMs: 5_000 };
const answer = z.object({ title: z.string() });
const prompt = { id: 'test.batch', version: 1 };
const fast = { windowMs: 20, pollMs: { first: 5, max: 20 } };

const request = (text: string): ModelRequest => ({
	model: 'mistral-large-latest',
	messages: [{ role: 'user', content: text }],
	maxTokens: 100,
	jsonSchema: { name: 'test', schema: { type: 'object' } }
});

let mock: MockProvider | undefined;
afterEach(async () => {
	await mock?.close();
	mock = undefined;
});

describe('the request hash', () => {
	it('is the same for the same request whatever the order of the keys', () => {
		expect(stableJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe('{"a":[{"c":3,"d":2}],"b":1}');
		const one = request('x');
		const two = {
			maxTokens: 100,
			jsonSchema: one.jsonSchema,
			messages: one.messages,
			model: one.model
		};
		expect(requestHash('mistral', one)).toBe(requestHash('mistral', two));
		expect(requestHash('mistral', one)).toMatch(/^[0-9a-f]{64}$/);
		expect(requestHash('anthropic', one)).not.toBe(requestHash('mistral', one));
		expect(requestHash('mistral', { ...one, maxTokens: 200 })).not.toBe(
			requestHash('mistral', one)
		);
	});
});

describe('the Mistral batch client', () => {
	it('sends a small batch inline and reads the answers by custom id', async () => {
		mock = await startMockProvider('mistral');
		mock.reply((r) => ({ text: `answer to ${JSON.stringify(r.body.messages)}`, inputTokens: 5 }));
		const client = new MistralBatch({ baseUrl: mock.url, apiKey: 'mk-secret-0123456789', http });
		const id = await client.submit([
			{ customId: 'a', request: request('one') },
			{ customId: 'b', request: request('two') }
		]);
		const job = mock.requests.find((r) => r.path === '/v1/batch/jobs');
		expect(job?.body).toMatchObject({
			model: 'mistral-large-latest',
			endpoint: '/v1/chat/completions'
		});
		expect(job?.body.requests).toHaveLength(2);
		expect(job?.headers.authorization).toBe('Bearer mk-secret-0123456789');
		const state = await client.check(id);
		expect(state.state).toBe('ended');
		const results = state.state === 'ended' ? state.results : [];
		expect(results.map((r) => r.customId).sort()).toEqual(['a', 'b']);
		const a = results.find((r) => r.customId === 'a');
		expect(a?.ok && a.response.text).toContain('one');
		expect(a?.ok && a.response.usage.inputTokens).toBe(5);
	});

	it('uploads a large batch as a file and reads the output file, failures included', async () => {
		mock = await startMockProvider('mistral');
		mock.batchPolls(2);
		mock.reply({ text: '{"title":"x"}' }, { text: '', status: 400 }, { text: '{"title":"z"}' });
		const client = new MistralBatch({ baseUrl: mock.url, apiKey: 'k', http, inlineLimitBytes: 10 });
		const id = await client.submit(
			['a', 'b', 'c'].map((c) => ({ customId: c, request: request(c) }))
		);
		expect(mock.requests.some((r) => r.path === '/v1/files')).toBe(true);
		expect((await client.check(id)).state).toBe('pending');
		const state = await client.check(id);
		const results = state.state === 'ended' ? state.results : [];
		expect(results.find((r) => r.customId === 'b')).toEqual({
			customId: 'b',
			ok: false,
			code: 'bad_request'
		});
		expect(results.filter((r) => r.ok)).toHaveLength(2);
	});
});

describe('the Anthropic batch client', () => {
	it('submits Messages bodies with custom ids and reads succeeded and errored results', async () => {
		mock = await startMockProvider('anthropic');
		mock.reply({ text: 'fine', outputTokens: 9 }, { text: '', status: 500 });
		const client = new AnthropicBatch({ baseUrl: mock.url, apiKey: 'sk-ant-secret-0123', http });
		const id = await client.submit([
			{ customId: 'a', request: { ...request('one'), model: 'claude-sonnet-5-5', system: 'S' } },
			{ customId: 'b', request: { ...request('two'), model: 'claude-sonnet-5-5' } }
		]);
		const sent = mock.requests.find((r) => r.path === '/v1/messages/batches');
		expect(sent?.headers['x-api-key']).toBe('sk-ant-secret-0123');
		expect(sent?.body.requests).toMatchObject([
			{ custom_id: 'a', params: { model: 'claude-sonnet-5-5', system: 'S', max_tokens: 100 } },
			{ custom_id: 'b' }
		]);
		const state = await client.check(id);
		const results = state.state === 'ended' ? state.results : [];
		expect(results).toEqual([
			{
				customId: 'a',
				ok: true,
				response: {
					text: 'fine',
					usage: { inputTokens: 11, outputTokens: 9 },
					finishReason: 'stop'
				}
			},
			{ customId: 'b', ok: false, code: 'server_error' }
		]);
	});
});

/** A gateway in batch mode over a stub provider whose batch endpoint is in memory. */
function batchSetup(script: (request: ModelRequest) => ModelResponse, polls = 1) {
	const store = memoryStore({
		slots: { author: { kind: 'mistral', params: { price: { inputPerMTok: 2, outputPerMTok: 2 } } } }
	});
	const requests = memoryRequestStore();
	const provider = stubProvider((r) => script(r), 'mistral');
	const batch = stubBatchApi(provider, { polls });
	const adapter: ProviderAdapter = Object.assign(provider, { batch });
	const make = () =>
		createGateway({
			store,
			adapterFor: () => adapter,
			background: { mode: 'batch', requests, transport: fast }
		});
	return { store, requests, provider, batch, gateway: make(), make };
}

const reply = (text: string): ModelResponse => ({
	text,
	usage: { inputTokens: 1000, outputTokens: 500 },
	finishReason: 'stop'
});

const ask = (gateway: ReturnType<typeof createGateway>, text: string, signal?: AbortSignal) =>
	gateway.generateObject({
		role: 'author',
		prompt,
		schema: answer,
		messages: [{ role: 'user', content: text }],
		context: { courseId: '0197a0a0-0000-7000-8000-0000000000c1' },
		signal
	});

describe('background calls through batches', () => {
	it('collects calls made together into one batch and charges half the price', async () => {
		const { gateway, batch, store } = batchSetup(() => reply('{"title":"t"}'));
		const results = await Promise.all(['a', 'b', 'c'].map((t) => ask(gateway, t)));
		expect(results.every((r) => r.ok)).toBe(true);
		expect(batch.submitted).toHaveLength(1);
		expect(batch.submitted[0]?.customIds).toHaveLength(3);
		// 1500 tokens at 2 dollars per million is 3000 micro-dollars live, 1500 in a batch.
		expect(store.calls.map((c) => [c.costMicroUsd, c.batch])).toEqual([
			[1500, true],
			[1500, true],
			[1500, true]
		]);
	});

	it('sends the repair round as a follow-up request in the next batch', async () => {
		const { gateway, batch } = batchSetup((r) =>
			r.messages.length === 1 ? reply('not json') : reply('{"title":"fixed"}')
		);
		const result = await ask(gateway, 'a');
		expect(result).toMatchObject({ ok: true, value: { title: 'fixed' }, repairRounds: 1 });
		expect(batch.submitted).toHaveLength(2);
	});

	it('answers an identical request from the store and charges it once', async () => {
		const { gateway, batch, provider, store, requests } = batchSetup(() => reply('{"title":"t"}'));
		await ask(gateway, 'same');
		const again = await ask(gateway, 'same');
		expect(again).toMatchObject({ ok: true, costMicroUsd: 0 });
		expect(provider.requests).toHaveLength(1);
		expect(batch.submitted).toHaveLength(1);
		expect(store.calls.map((c) => c.costMicroUsd)).toEqual([1500, 0]);
		expect([...requests.rows.values()].map((r) => r.status)).toEqual(['done']);
	});

	it('waits for the pending batch of a request after a restart instead of sending it again', async () => {
		const setup = batchSetup(() => reply('{"title":"t"}'), 3);
		const first = ask(setup.gateway, 'long');
		// The first worker stops while the batch is pending.
		await new Promise((resolve) => setTimeout(resolve, 40));
		setup.gateway.interrupt();
		await expect(first).rejects.toBeInstanceOf(BatchWaitInterrupted);
		expect([...setup.requests.rows.values()].map((r) => r.status)).toEqual(['pending']);
		// The job runs again on a new worker and finds the same batch.
		const result = await ask(setup.make(), 'long');
		expect(result).toMatchObject({ ok: true, value: { title: 't' }, costMicroUsd: 1500 });
		expect(setup.batch.submitted).toHaveLength(1);
	});

	it('sends a request again when its batch failed it', async () => {
		let calls = 0;
		const setup = batchSetup(() => {
			calls += 1;
			if (calls === 1) throw new Error('the provider failed');
			return reply('{"title":"t"}');
		});
		const failed = await ask(setup.gateway, 'x');
		expect(failed).toMatchObject({ ok: false, reason: 'provider_error', code: 'server_error' });
		const retried = await ask(setup.gateway, 'x');
		expect(retried.ok).toBe(true);
		expect(setup.batch.submitted).toHaveLength(2);
	});
});

describe('an account that may not batch', () => {
	it('sends the calls live at full price and does not ask for a batch again at once', async () => {
		const setup = batchSetup(() => reply('{"title":"t"}'));
		let attempts = 0;
		setup.batch.submit = () => {
			attempts += 1;
			return Promise.reject(new ProviderError('http_402', 402));
		};
		const first = await ask(setup.gateway, 'a');
		const second = await ask(setup.gateway, 'b');
		expect([first.ok, second.ok]).toEqual([true, true]);
		expect(attempts).toBe(1);
		expect(setup.provider.requests).toHaveLength(2);
		expect(setup.store.calls.map((c) => [c.costMicroUsd, c.batch])).toEqual([
			[3000, false],
			[3000, false]
		]);
	});

	it('does not fall back to live when the batch failed for another reason', async () => {
		const setup = batchSetup(() => reply('{"title":"t"}'));
		setup.batch.submit = () => Promise.reject(new ProviderError('server_error', 500));
		const result = await ask(setup.gateway, 'a');
		expect(result).toMatchObject({ ok: false, reason: 'provider_error', code: 'server_error' });
		expect(setup.provider.requests).toHaveLength(0);
	});
});

describe('budgets with calls that run at once', () => {
	it('count what the running calls are expected to cost, so that not all of them pass', async () => {
		const course = '0197a0a0-0000-7000-8000-0000000000c1';
		const store = memoryStore({
			slots: {
				author: { kind: 'mistral', params: { price: { inputPerMTok: 2, outputPerMTok: 2 } } }
			},
			budgets: [{ scope: 'course', scopeId: course, limitMicroUsd: 10 }]
		});
		const provider = stubProvider(() => reply('{"title":"t"}'), 'mistral');
		const adapter = Object.assign(provider, { batch: stubBatchApi(provider) });
		const gateway = createGateway({
			store,
			adapterFor: () => adapter,
			background: { mode: 'batch', requests: memoryRequestStore(), transport: fast }
		});
		// 40 characters are about 10 tokens, 10 micro-dollars at the batch price: one call fills the budget.
		const results = await Promise.all(['a', 'b', 'c'].map((t) => ask(gateway, t.repeat(40))));
		expect(results.map((r) => (r.ok ? 'ok' : r.reason))).toEqual([
			'ok',
			'budget_reached',
			'budget_reached'
		]);
	});
});

describe('background calls in live mode', () => {
	it('remembers the answer, so that a retried job does not ask again', async () => {
		const store = memoryStore({ slots: { author: {} } });
		const requests = memoryRequestStore();
		const provider = stubProvider(() => reply('{"title":"t"}'));
		const gateway = createGateway({
			store,
			adapterFor: () => provider,
			background: { mode: 'live', requests }
		});
		await ask(gateway, 'one');
		const again = await ask(gateway, 'one');
		expect(again.ok).toBe(true);
		expect(provider.requests).toHaveLength(1);
		expect(store.calls.map((c) => c.batch)).toEqual([false, false]);
	});

	it('sends a request refused with 429 again after a wait, and fails once the waits run out', async () => {
		const store = memoryStore({ slots: { author: {} } });
		const provider = stubProvider((request) => {
			const text = request.messages[0]?.content;
			const refusals = text === 'busy' ? Infinity : 2;
			const seen = provider.requests.filter((r) => r.messages[0]?.content === text).length;
			return seen <= refusals ? new ProviderError('rate_limited', 429) : reply('{"title":"t"}');
		});
		const gateway = createGateway({
			store,
			adapterFor: () => provider,
			background: { mode: 'live', requests: memoryRequestStore(), rateLimitBackoffMs: [1, 1, 1] }
		});
		expect((await ask(gateway, 'one')).ok).toBe(true);
		expect(provider.requests).toHaveLength(3);
		const busy = await ask(gateway, 'busy');
		expect(busy).toMatchObject({ ok: false, code: 'rate_limited' });
		expect(provider.requests).toHaveLength(3 + 4);
	});

	it('sends at most `liveConcurrency` requests at once', async () => {
		let active = 0;
		let peak = 0;
		const provider: ProviderAdapter = {
			kind: 'mistral',
			async complete() {
				active += 1;
				peak = Math.max(peak, active);
				await new Promise((resolve) => setTimeout(resolve, 5));
				active -= 1;
				return reply('{"title":"t"}');
			},
			// eslint-disable-next-line require-yield, @typescript-eslint/require-await
			async *stream() {
				throw new Error('not used');
			}
		};
		const gateway = createGateway({
			store: memoryStore({ slots: { author: {} } }),
			adapterFor: () => provider,
			background: { mode: 'live', requests: memoryRequestStore(), liveConcurrency: 3 }
		});
		const results = await Promise.all(
			Array.from({ length: 10 }, (_, i) => ask(gateway, `call ${i}`))
		);
		expect(results.every((r) => r.ok)).toBe(true);
		expect(peak).toBe(3);
	});
});
