import {
	createProvider,
	insertLlmCall,
	listLlmCalls,
	listProvidersWithKey,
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
import { Keyring } from './crypto';
import { createGateway } from './gateway';
import { keyVersionsInUse, rotateProviderKeys } from './rotate';
import { createDbStore, redisSpendCache } from './store';
import { startMockProvider, type MockProvider } from './testing';
import { testSlot } from './test-call';

// The integration test of M3 for the gateway: one structured call through a slot against a
// mock server of each wire format, with the call log in the real database. The mock servers
// stand in for Mistral, Anthropic and an OpenAI-compatible endpoint; no real one is reached.

const plan: { kind: ProviderKind; role: ModelRole; model: string; key: string }[] = [
	{ kind: 'mistral', role: 'author', model: 'mistral-large-latest', key: 'mk-mistral-0123456789' },
	{
		kind: 'anthropic',
		role: 'validator',
		model: 'claude-sonnet-5-5',
		key: 'ak-anthropic-0123456789'
	},
	{
		kind: 'openai_compatible',
		role: 'grader',
		model: 'local-model',
		key: 'ok-compatible-0123456789'
	}
];

describe('one structured call through a slot, on all three wire formats', () => {
	let database: TestDatabase;
	const mocks = new Map<ProviderKind, MockProvider>();
	const keyring = new Keyring(
		[
			{ version: 2, key: new Uint8Array(32).fill(2) },
			{ version: 1, key: new Uint8Array(32).fill(1) }
		],
		2
	);
	const oldRing = new Keyring([{ version: 1, key: new Uint8Array(32).fill(1) }], 1);

	beforeAll(async () => {
		database = await createTestDatabase();
		for (const { kind, role, model, key } of plan) {
			const mock = await startMockProvider(kind);
			mocks.set(kind, mock);
			// Stored under the old master key, to be rotated later in this file.
			const encrypted = oldRing.encrypt(key);
			const created = await createProvider(database.db, {
				kind,
				label: kind,
				baseUrl: mock.url,
				apiKeyCiphertext: encrypted.ciphertext,
				keyVersion: encrypted.keyVersion
			});
			await setModelSlot(database.db, {
				role,
				providerId: created.id,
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

	it('succeeds on Mistral, Anthropic and an OpenAI-compatible endpoint, and logs every call', async () => {
		const gateway = createGateway({ store: createDbStore({ db: database.db, keyring }) });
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

			// The decrypted key reached the provider in the header of its wire format.
			const sent = mock.requests.at(-1)!;
			expect(kind === 'anthropic' ? sent.headers['x-api-key'] : sent.headers.authorization).toBe(
				kind === 'anthropic' ? key : `Bearer ${key}`
			);
		}

		const calls = await listLlmCalls(database.db, { limit: 10 });
		expect(calls).toHaveLength(3);
		expect(calls.map((call) => call.role).sort()).toEqual(['author', 'grader', 'validator']);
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
			expect(call.providerId).not.toBeNull();
		}
		// No key and no prompt text anywhere in the log.
		const dump = JSON.stringify(calls);
		for (const { key } of plan) expect(dump).not.toContain(key);
		expect(dump).not.toContain('pelican');
	});

	it('repairs against a real wire format and logs one row for the repaired call', async () => {
		const gateway = createGateway({ store: createDbStore({ db: database.db, keyring }) });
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
		const gateway = createGateway({ store: createDbStore({ db: database.db, keyring }) });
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

	it('rotates the master key: every row moves to the current key and calls still work', async () => {
		expect(await keyVersionsInUse(database.db)).toEqual([1]);
		expect(await rotateProviderKeys(database.db, keyring)).toEqual({
			rotated: 3,
			alreadyCurrent: 0
		});
		expect(await keyVersionsInUse(database.db)).toEqual([2]);
		expect(await rotateProviderKeys(database.db, keyring)).toEqual({
			rotated: 0,
			alreadyCurrent: 3
		});

		// The old key is gone from the environment: only the current one is left.
		const retired = new Keyring([{ version: 2, key: new Uint8Array(32).fill(2) }], 2);
		const rows = await listProvidersWithKey(database.db);
		for (const row of rows) {
			const plain = retired.decrypt(row.apiKeyCiphertext, row.keyVersion);
			expect(plan.map((entry) => entry.key)).toContain(plain);
			expect(row.apiKeyCiphertext).not.toContain(plain);
		}
		const gateway = createGateway({ store: createDbStore({ db: database.db, keyring: retired }) });
		mocks.get('openai_compatible')!.reply({ text: '{"ok": true, "echo": "x"}' });
		expect(
			await gateway.generateObject({
				role: 'grader',
				prompt: adminSlotTest,
				schema: output,
				messages: [{ role: 'user', content: 'x' }]
			})
		).toMatchObject({ ok: true });
	});

	it('stops at the budget with the real log and the redis counter, and says why', async () => {
		const redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379/10', { db: 10 });
		const key = new Date().toISOString().slice(0, 7);
		await redis.del(`budget:${key}:instance:-`);
		try {
			const store = createDbStore({ db: database.db, keyring, cache: redisSpendCache(redis) });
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
			providerId: null,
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
