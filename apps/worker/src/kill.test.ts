import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { getJobRun } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { readEventsAfter, userChannel, type StoredEvent } from '@teach/jobs/events';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { testDefinitions } from './testing/definitions';
import {
	countEffects,
	deleteKeys,
	makeEffectTable,
	randomUuid,
	testPrefix,
	testRedisUrl,
	waitFor
} from './testing/support';

// M3 exit criterion: killing the worker in the middle of a job and restarting it completes the
// job exactly once. The workers here are real processes (bun testing/child.ts) and the kill is
// SIGKILL: nothing in the process gets a chance to clean up. Redis database 9, keys of the
// test's own prefix and of its own channels only.

const childFile = fileURLToPath(new URL('./testing/child.ts', import.meta.url));
const redisUrl = testRedisUrl();

let database: TestDatabase;
let redis: Redis;
let system: JobSystem;
let prefix: string;
let userId: string;
const children: ChildProcess[] = [];

function startChild(): {
	process: ChildProcess;
	ready: Promise<void>;
	exit: Promise<number | null>;
} {
	const child = spawn('bun', [childFile], {
		env: {
			...process.env,
			DATABASE_URL: database.url,
			REDIS_URL: redisUrl,
			TEST_QUEUE_PREFIX: prefix,
			TEST_LOCK_MS: '1000',
			TEST_STALLED_MS: '500'
		},
		stdio: ['ignore', 'pipe', 'pipe']
	});
	children.push(child);
	let output = '';
	child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
	const ready = new Promise<void>((resolve, reject) => {
		child.stdout.on('data', (chunk: Buffer) => {
			if (chunk.toString().includes('ready')) resolve();
		});
		child.once('exit', () => reject(new Error(`the worker ended before it was ready: ${output}`)));
	});
	const exit = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));
	return { process: child, ready, exit };
}

async function events(): Promise<StoredEvent[]> {
	return readEventsAfter(redis, userChannel(userId), '0-0');
}

beforeAll(async () => {
	database = await createTestDatabase();
	await makeEffectTable(database);
	redis = new Redis(redisUrl);
	system = createJobSystem({
		db: database.db,
		redisUrl,
		definitions: testDefinitions,
		prefix: (prefix = testPrefix())
	});
	userId = randomUuid();
});

afterEach(() => {
	for (const child of children.splice(0)) child.kill('SIGKILL');
});

afterAll(async () => {
	await system.close();
	await deleteKeys(redis, `${prefix}:*`, `evt:*${userId}`);
	redis.disconnect();
	await database.drop();
});

describe('a worker killed in the middle of a job', () => {
	it('is replaced by one that completes the job exactly once', async () => {
		const queued = await system.enqueue(
			'test.effect',
			{ token: 'kill', steps: 10, stepMs: 250 },
			{ entityId: randomUuid(), userId }
		);
		expect(queued.outcome).toBe('queued');

		const first = startChild();
		await first.ready;

		// In the middle: it runs, and has reported some progress but not the end.
		await waitFor(async () => {
			const progress = (await events()).filter((event) => event.type === 'job.progress');
			return progress.length >= 3 || undefined;
		}, 'progress of the first worker');
		first.process.kill('SIGKILL');
		await first.exit;

		const interrupted = await getJobRun(database.db, queued.jobRunId);
		expect(interrupted?.status).toBe('running');
		expect(interrupted?.attemptCount).toBe(1);
		expect(await countEffects(database, queued.jobRunId)).toBe(0);

		const second = startChild();
		await second.ready;
		const done = await waitFor(
			async () => {
				const row = await getJobRun(database.db, queued.jobRunId);
				return row?.status === 'succeeded' ? row : undefined;
			},
			'the second worker to finish the job',
			25_000
		);
		expect(done.attemptCount).toBe(2);
		expect(done.error).toBeNull();

		// Nothing is repeated afterwards, and a third start finds nothing to do.
		await new Promise((resolve) => setTimeout(resolve, 1_500));
		expect(await countEffects(database, queued.jobRunId)).toBe(1);

		const heard = (await events()).map((event) => event.type);
		expect(heard.filter((type) => type === 'job.queued')).toHaveLength(1);
		expect(heard.filter((type) => type === 'job.started')).toHaveLength(2);
		expect(heard.filter((type) => type === 'job.succeeded')).toHaveLength(1);
		expect(heard.at(-1)).toBe('job.succeeded');

		// The same work, asked for again, is not repeated.
		const again = await system.enqueue(
			'test.effect',
			{ stepMs: 250, steps: 10, token: 'kill' },
			{ entityId: done.entityId, userId }
		);
		expect(again).toMatchObject({ jobRunId: queued.jobRunId, outcome: 'done' });
		expect(await countEffects(database, queued.jobRunId)).toBe(1);

		// A stop signal ends a worker that has nothing to do, cleanly.
		second.process.kill('SIGTERM');
		expect(await second.exit).toBe(0);
	}, 60_000);

	it('finishes the job it runs before it stops, on SIGTERM', async () => {
		const queued = await system.enqueue(
			'test.effect',
			{ token: 'term', steps: 6, stepMs: 200 },
			{ entityId: randomUuid(), userId }
		);
		const worker = startChild();
		await worker.ready;
		await waitFor(async () => {
			const row = await getJobRun(database.db, queued.jobRunId);
			return row?.status === 'running' || undefined;
		}, 'the job to start');

		worker.process.kill('SIGTERM');
		expect(await worker.exit).toBe(0);

		const row = await getJobRun(database.db, queued.jobRunId);
		expect(row?.status).toBe('succeeded');
		expect(row?.attemptCount).toBe(1);
		expect(await countEffects(database, queued.jobRunId)).toBe(1);
	}, 30_000);

	it('puts jobs that Redis lost back into the queue when it starts', async () => {
		const queued = await system.enqueue(
			'test.effect',
			{ token: 'lost', steps: 1, stepMs: 10 },
			{ entityId: randomUuid(), userId }
		);
		// Redis forgets the queue, as after a loss of its data.
		await deleteKeys(redis, `${prefix}:*`);
		expect(await system.queue('generate').getJob(queued.jobRunId)).toBeUndefined();

		const worker = startChild();
		await worker.ready;
		const done = await waitFor(async () => {
			const row = await getJobRun(database.db, queued.jobRunId);
			return row?.status === 'succeeded' ? row : undefined;
		}, 'the recovered job to finish');
		expect(done.attemptCount).toBe(1);
		expect(await countEffects(database, queued.jobRunId)).toBe(1);
	}, 30_000);
});
