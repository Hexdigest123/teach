import { error } from '@sveltejs/kit';
import { listFeedback, listProviders, schema } from '@teach/db';
import { createAttemptFixture } from '@teach/db/fixtures';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { jobDefinitions } from '@teach/jobs';
import { logKey, userChannel } from '@teach/jobs/events';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { createDbStore, createGateway, Keyring } from '@teach/llm';
import { startMockProvider, type MockProvider } from '@teach/llm/testing';
import { parseEnv } from '@teach/config';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createExplainHandler } from '../../../../../worker/src/handlers/explain';
import { silentLogger } from '../../../../../worker/src/log';
import { startWorker, type RunningWorker } from '../../../../../worker/src/runtime';
import type { SessionUser } from '../auth/types.ts';
import type { LlmAdminDeps, LlmAdminEvent } from './llm-shared.ts';
import { createProviderAction } from './providers.ts';
import { saveSlotAction, testSlotAction } from './slots.ts';

// M3 integration test. An admin saves a provider (a local mock server speaks the wire format),
// runs the test call of the explainer slot through the route logic, and a verdict then makes the
// explanation job run on a real BullMQ worker, which writes the feedback row and announces it
// on the event stream of the learner. PostgreSQL and Redis (database 10, keys of its own) are
// real; only the model provider is a stand-in, because no real key exists here.

const keyring = new Keyring([{ version: 1, key: Buffer.alloc(32, 5) }], 1);
const apiKey = 'sk-mock-0123456789abcdef-LAST';
const misconceptionIds = [
	'0197a0a0-0000-7000-8000-000000000001',
	'0197a0a0-0000-7000-8000-000000000002'
];

function redisUrl(): string {
	const { REDIS_URL } = parseEnv(process.env, ['REDIS_URL']);
	const url = new URL(REDIS_URL);
	url.pathname = '/10';
	return url.href;
}

describe('the model gateway, the admin screens and the worker together', () => {
	let database: TestDatabase;
	let mock: MockProvider;
	let redis: Redis;
	let jobs: JobSystem;
	let worker: RunningWorker;
	let admin: SessionUser;
	const prefix = `bull-m3-admin-${Math.random().toString(36).slice(2, 8)}`;
	const channels: string[] = [];

	const deps = (): LlmAdminDeps => ({
		db: database.db,
		keyring: () => keyring,
		gateway: () => gateway(),
		jobs: () => jobs,
		stepUp: {
			require: () => {
				if (!confirmed) error(403, 'Confirm', { code: 'step_up_required' });
				return Promise.resolve();
			}
		},
		actorOf: () => ({ id: null })
	});
	let confirmed = false;
	const gateway = () => createGateway({ store: createDbStore({ db: database.db, keyring }) });

	function eventFor(fields: Record<string, string>): LlmAdminEvent {
		const body = new FormData();
		for (const [name, value] of Object.entries(fields)) body.set(name, value);
		return {
			locals: { theme: 'system', user: admin, session: null },
			url: new URL('http://localhost/admin/x'),
			request: new Request('http://localhost/admin/x', { method: 'POST', body }),
			isDataRequest: false,
			getClientAddress: () => '203.0.113.7'
		};
	}

	beforeAll(async () => {
		database = await createTestDatabase();
		mock = await startMockProvider('openai_compatible');
		mock.reply((request) => {
			const sent = JSON.stringify(request.body).replaceAll('\\n', '\n');
			if (sent.includes('Decision:')) {
				return {
					text: JSON.stringify({
						misconceptionId: misconceptionIds[1],
						explanationMd: 'A matrix with three distinct eigenvalues is diagonalisable.',
						citations: []
					}),
					inputTokens: 300,
					outputTokens: 40
				};
			}
			const word = /DATA word>>>\n(\w+)\n<<<END/.exec(sent)?.[1] ?? 'none';
			return { text: JSON.stringify({ ok: true, echo: word }), inputTokens: 50, outputTokens: 8 };
		});
		const [ada] = await database.db
			.insert(schema.user)
			.values({ name: 'Ada Admin', email: 'ada@example.org', emailVerified: true, role: 'admin' })
			.returning();
		if (!ada) throw new Error('admin');
		admin = {
			id: ada.id,
			email: ada.email,
			name: ada.name,
			role: 'admin',
			locale: 'en',
			timeZone: 'UTC'
		};

		redis = new Redis(redisUrl(), { maxRetriesPerRequest: 2 });
		jobs = createJobSystem({
			db: database.db,
			redisUrl: redisUrl(),
			definitions: jobDefinitions,
			prefix
		});
		worker = startWorker({
			db: database.db,
			redisUrl: redisUrl(),
			definitions: jobDefinitions,
			handlers: {
				'explain.attempt': createExplainHandler({ gateway }),
				'system.selftest': () => Promise.resolve()
			},
			prefix,
			log: silentLogger
		});
		await worker.ready;
	});

	afterAll(async () => {
		await worker.close();
		await jobs.close();
		for (const channel of channels) await redis.unlink(logKey(channel));
		redis.disconnect();
		await mock.close();
		await database.drop();
	});

	it('saves a provider, tests the slot, and writes the explanation of a verdict through the worker', async () => {
		// The key of a provider needs the step-up check.
		const refused = await createProviderAction(deps(), eventFor({})).catch(
			(thrown: unknown) => thrown
		);
		expect(refused).toMatchObject({ status: 403 });
		confirmed = true;

		const created = await createProviderAction(
			deps(),
			eventFor({
				kind: 'openai_compatible',
				label: 'Mock',
				baseUrl: mock.url,
				apiKey,
				allowPrivate: 'on'
			})
		);
		expect(created).toMatchObject({ form: 'create', done: true });
		const [provider] = await listProviders(database.db);
		if (!provider) throw new Error('provider');

		await saveSlotAction(
			deps(),
			eventFor({ role: 'explainer', providerId: provider.id, model: 'mock-model' })
		);
		const tested = await testSlotAction(deps(), eventFor({ role: 'explainer' }));
		expect(tested).toMatchObject({
			form: 'test',
			done: true,
			outcome: { ok: true, model: 'mock-model' }
		});
		// The key left the database only to go to the provider, in the header of the call.
		expect(mock.requests[0]?.headers.authorization).toBe(`Bearer ${apiKey}`);

		const { attempt, learner } = await createAttemptFixture(database.db, {
			verdict: 'incorrect',
			params: {
				misconceptions: [
					{ id: misconceptionIds[0], label: 'Eigenvalues are the diagonal entries' },
					{ id: misconceptionIds[1], label: 'Repeated eigenvalues break diagonalisability' }
				]
			}
		});
		channels.push(userChannel(learner.id));
		const queued = await jobs.enqueue(
			'explain.attempt',
			{ attemptId: attempt.id, locale: 'en' },
			{ entityId: attempt.id, userId: learner.id, courseId: null }
		);
		expect(queued.outcome).toBe('queued');

		const deadline = Date.now() + 20_000;
		let rows = await listFeedback(database.db, attempt.id);
		while (rows.length === 0 && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 150));
			rows = await listFeedback(database.db, attempt.id);
		}
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			bodyMd: 'A matrix with three distinct eigenvalues is diagonalisable.',
			misconceptionId: misconceptionIds[1],
			model: 'mock-model',
			promptVersion: 'explain.attempt@2'
		});

		// The learner's channel heard of it, and the event carries the job, not the text.
		let heard: string[] = [];
		while (!heard.some((line) => line.includes('job.succeeded')) && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 100));
			const entries = await redis.xrange(logKey(userChannel(learner.id)), '-', '+');
			heard = entries.map((entry) => entry[1].join(' '));
		}
		expect(heard.some((line) => line.includes('job.succeeded'))).toBe(true);
		expect(heard.join(' ')).toContain('explain.attempt');
		expect(heard.join(' ')).not.toContain('three distinct eigenvalues');

		// The same job once more changes nothing: the row says it has succeeded.
		const again = await jobs.enqueue(
			'explain.attempt',
			{ attemptId: attempt.id, locale: 'en' },
			{ entityId: attempt.id, userId: learner.id, courseId: null }
		);
		expect(again.outcome).toBe('done');
		expect(await listFeedback(database.db, attempt.id)).toHaveLength(1);
	}, 60_000);
});
