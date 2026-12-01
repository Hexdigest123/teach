import {
	insertLlmCall,
	listLlmCalls,
	setBudget,
	setModelSlot,
	type ModelRole,
	type ProviderKind
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { adminSlotTest, slotTestMessage } from '@teach/prompts';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createGateway } from './gateway';
import { createDbStore, redisSpendCache } from './store';
import { startMockProvider, type MockProvider } from './testing';
import { testSlot } from './test-call';

// The integration test of the gateway: one structured call through a slot against a mock server
// of each wire format, with the slots and the call log in the real database and the keys as the
// environment gives them. The mock servers stand in for Mistral and Anthropic; no real one is
// reached.

const plan: { kind: ProviderKind; role: ModelRole; model: string; key: string }[] = [
	{ kind: 'mistral', role: 'author', model: 'mistral-large-latest', key: 'mk-mistral-0123456789' },
	{
		kind: 'anthropic',
		role: 'validator',
		model: 'claude-sonnet-5-5',
		key: 'ak-anthropic-0123456789'
	}
];
const keyOf = (kind: ProviderKind) => plan.find((entry) => entry.kind === kind)!.key;

describe('one structured call through a slot, on both wire formats', () => {
	let database: TestDatabase;
	const mocks = new Map<ProviderKind, MockProvider>();
	const keys = { mistral: keyOf('mistral'), anthropic: keyOf('anthropic') };
	const baseUrls = () => ({
		mistral: mocks.get('mistral')!.url,
		anthropic: mocks.get('anthropic')!.url
	});
	const storeWith = (options: { keys?: { mistral: string; anthropic?: string } } = {}) =>
		createDbStore({ db: database.db, keys: options.keys ?? keys, baseUrls: baseUrls() });

	beforeAll(async () => {
		database = await createTestDatabase();
		for (const { kind, role, model } of plan) {
			mocks.set(kind, await startMockProvider(kind));
			await setModelSlot(database.db, {
				role,
				provider: kind,
				model,
				params: { schema_version: 1, price: { inputPerMTok: 2, outputPerMTok: 10 } }
			});
		}
	});
	afterAll(async () => {
		await Promise.all([...mocks.values()].map((mock) => mock.close()));
		await database.drop();
	});

	const output = z.object({ ok: z.boolean(), echo: z.string() });

	it('succeeds on Mistral and Anthropic, and logs every call', async () => {
		const gateway = createGateway({ store: storeWith() });
		for (const { kind, role, model, key } of plan) {
			const mock = mocks.get(kind)!;
			mock.reply({ text: '{"ok": true, "echo": "pelican"}', inputTokens: 120, outputTokens: 30 });
			const result = await gateway.generateObject({
				role,
				prompt: adminSlotTest,
				schema: output,
				messages: [{ role: 'user', content: slotTestMessage('pelican') }],
				context: { entityKind: 'integration', entityId: kind }
			});
			expect(result).toMatchObject({
				ok: true,
				value: { ok: true, echo: 'pelican' },
				model,
				costMicroUsd: 120 * 2 + 30 * 10,
				repairRounds: 0
			});

			// The key of the environment reached the provider in the header of its wire format.
			const sent = mock.requests.at(-1)!;
			expect(kind === 'anthropic' ? sent.headers['x-api-key'] : sent.headers.authorization).toBe(
				kind === 'anthropic' ? key : `Bearer ${key}`
			);
		}

		const calls = await listLlmCalls(database.db, { limit: 10 });
		expect(calls).toHaveLength(2);
		expect(calls.map((call) => [call.role, call.provider]).sort()).toEqual([
			['author', 'mistral'],
			['validator', 'anthropic']
		]);
		for (const call of calls) {
			expect(call).toMatchObject({
				status: 'ok',
				promptId: 'admin.slot-test',
				promptVersion: 1,
				inputTokens: 120,
				outputTokens: 30,
				costMicroUsd: 540,
				repairRounds: 0
			});
			expect(call.latencyMs).toBeGreaterThanOrEqual(0);
		}
		// No key and no prompt text anywhere in the log.
		const dump = JSON.stringify(calls);
		for (const { key } of plan) expect(dump).not.toContain(key);
		expect(dump).not.toContain('pelican');
	});

	it('repairs against a real wire format and logs one row for the repaired call', async () => {
		const gateway = createGateway({ store: storeWith() });
		const mock = mocks.get('anthropic')!;
		mock.reply({ text: '{"ok": "yes"}' }, { text: '{"ok": true, "echo": "heron"}' });
		const before = (await listLlmCalls(database.db, { limit: 50 })).length;
		const result = await gateway.generateObject({
			role: 'validator',
			prompt: adminSlotTest,
			schema: output,
			messages: [{ role: 'user', content: slotTestMessage('heron') }]
		});
		expect(result).toMatchObject({ ok: true, repairRounds: 1 });
		const after = await listLlmCalls(database.db, { limit: 50 });
		expect(after.length).toBe(before + 1);
		expect(after[0]).toMatchObject({ repairRounds: 1, inputTokens: 22 });
	});

	it('runs the test call of the admin screen through the same path', async () => {
		const gateway = createGateway({ store: storeWith() });
		const mock = mocks.get('mistral')!;
		mock.reply((request) => {
			const messages = request.body.messages as { content: string }[];
			const word = /<<<DATA word>>>\n(\w+)\n/.exec(messages.at(-1)?.content ?? '')?.[1] ?? '';
			return { text: JSON.stringify({ ok: true, echo: word }) };
		});
		expect(await testSlot(gateway, 'author')).toMatchObject({
			ok: true,
			model: 'mistral-large-latest'
		});
		mock.reply({ text: '{"ok": true, "echo": "wrong"}' });
		expect(await testSlot(gateway, 'author')).toMatchObject({
			ok: false,
			reason: 'invalid_output'
		});
	});

	it('serves a role from the built-in default when it is unset or its provider has no key', async () => {
		// No Anthropic key: the validator slot stored on Anthropic falls back to the Mistral default.
		const gateway = createGateway({ store: storeWith({ keys: { mistral: keys.mistral } }) });
		const mistral = mocks.get('mistral')!;
		const anthropicRequests = mocks.get('anthropic')!.requests.length;
		for (const role of ['validator', 'grader'] as const) {
			mistral.reply({ text: '{"ok": true, "echo": "x"}' });
			expect(
				await gateway.generateObject({
					role,
					prompt: adminSlotTest,
					schema: output,
					messages: [{ role: 'user', content: 'x' }]
				})
			).toMatchObject({ ok: true, provider: 'mistral', model: 'mistral-large-4' });
			const sent = mistral.requests.at(-1)!;
			expect(sent.body).toMatchObject({ model: 'mistral-large-4', reasoning_effort: 'low' });
			expect(sent.headers.authorization).toBe(`Bearer ${keys.mistral}`);
		}
		expect(mocks.get('anthropic')!.requests.length).toBe(anthropicRequests);
		expect(await storeWith().resolveSlot('validator')).toMatchObject({
			kind: 'anthropic',
			source: 'stored'
		});
		expect(
			await storeWith({ keys: { mistral: keys.mistral } }).resolveSlot('validator')
		).toMatchObject({
			kind: 'mistral',
			source: 'fallback'
		});
	});

	it('stops at the budget with the real log and the redis counter, and says why', async () => {
		const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379/10', { db: 10 });
		const key = new Date().toISOString().slice(0, 7);
		await redis.del(`budget:${key}:instance:-`);
		try {
			const store = createDbStore({
				db: database.db,
				keys,
				baseUrls: baseUrls(),
				cache: redisSpendCache(redis)
			});
			const gateway = createGateway({ store });
			// Everything logged so far this month counts; the limit is just above it.
			const spent = (await listLlmCalls(database.db, { limit: 200 })).reduce(
				(sum, call) => sum + call.costMicroUsd,
				0
			);
			await setBudget(database.db, 'instance', null, spent + 600);
			const mock = mocks.get('mistral')!;
			mock.reply({ text: '{"ok": true, "echo": "x"}', inputTokens: 120, outputTokens: 30 });
			const call = () =>
				gateway.generateObject({
					role: 'author',
					prompt: adminSlotTest,
					schema: output,
					messages: [{ role: 'user', content: 'x' }]
				});

			expect(await call()).toMatchObject({ ok: true });
			expect(await call()).toMatchObject({ ok: true });
			const requestsBefore = mock.requests.length;
			expect(await call()).toMatchObject({
				ok: false,
				reason: 'budget_reached',
				scope: 'instance',
				limitMicroUsd: spent + 600,
				spentMicroUsd: spent + 1080
			});
			expect(mock.requests.length).toBe(requestsBefore);
			expect(await redis.get(`budget:${key}:instance:-`)).toBe(String(spent + 1080));

			const newest = (await listLlmCalls(database.db, { limit: 1 }))[0];
			expect(newest).toMatchObject({
				status: 'budget_reached',
				errorCode: 'budget_instance',
				costMicroUsd: 0
			});
		} finally {
			await redis.del(`budget:${key}:instance:-`);
			redis.disconnect();
		}
	});

	it('writes a call row for a row inserted by hand just as the gateway does', async () => {
		const id = await insertLlmCall(database.db, {
			role: 'tutor',
			provider: null,
			model: 'm',
			promptId: 'p',
			promptVersion: 1,
			inputTokens: 1,
			outputTokens: 1,
			costMicroUsd: 1,
			latencyMs: 1,
			repairRounds: 0,
			status: 'ok'
		});
		expect(id).toMatch(/^[0-9a-f-]{36}$/);
	});
});
