import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseEnv } from '@teach/config';
import { insertJobRun, type JobRun } from '@teach/db';
import type { TestDatabase } from '@teach/db/testing';
import { inputHash, type AnyJobDefinition } from '@teach/jobs';
import { Redis } from 'ioredis';
import { createEffectTable } from './definitions';

/** Redis database 10 is for tests that keep to keys of their own; the development stack keeps to 0. */
export const testRedisDatabase = 10;

export function testRedisUrl(): string {
	const { REDIS_URL } = parseEnv(process.env, ['REDIS_URL']);
	const url = new URL(REDIS_URL);
	url.pathname = `/${testRedisDatabase}`;
	return url.href;
}

export const randomUuid = (): string => crypto.randomUUID();

/** A prefix of BullMQ keys that no other test run shares. */
export const testPrefix = (): string => `bull-test-${randomBytes(5).toString('hex')}`;

/** Removes the keys that match a pattern from the test database of Redis. Never FLUSHALL. */
export async function deleteKeys(redis: Redis, ...patterns: string[]): Promise<void> {
	if (redis.options.db !== testRedisDatabase)
		throw new Error('not the Redis database of the tests');
	for (const pattern of patterns) {
		let cursor = '0';
		do {
			const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 500);
			cursor = next;
			if (keys.length > 0) await redis.unlink(...keys);
		} while (cursor !== '0');
	}
}

export async function makeEffectTable(database: TestDatabase): Promise<void> {
	await database.pool.query(createEffectTable);
}

export async function countEffects(database: TestDatabase, jobRunId: string): Promise<number> {
	const result = await database.pool.query<{ count: string }>(
		'select count(*) from test_effect where job_run_id = $1',
		[jobRunId]
	);
	return Number(result.rows[0]?.count ?? 0);
}

/** A job_run row for a definition, as the enqueue would have made it, without touching the queue. */
export async function insertRun(
	database: TestDatabase,
	definition: AnyJobDefinition,
	input: Record<string, unknown>,
	options: { entityId?: string; userId?: string | null } = {}
): Promise<JobRun> {
	const parsed = definition.input.parse(input) as object;
	const { run } = await insertJobRun(database.db, {
		kind: definition.kind,
		queue: definition.queue,
		entityType: definition.entityType,
		entityId: options.entityId ?? randomUuid(),
		userId: options.userId ?? null,
		inputHash: inputHash(parsed),
		input: { schema_version: 1, ...parsed }
	});
	return run;
}

/** Polls until `check` returns a value, or fails after `timeoutMs`. */
export async function waitFor<T>(
	check: () => Promise<T | undefined | false>,
	what: string,
	timeoutMs = 15_000
): Promise<T> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const value = await check();
		if (value !== undefined && value !== false) return value;
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

const childFile = fileURLToPath(new URL('./child.ts', import.meta.url));

export interface TestWorker {
	process: ChildProcess;
	/** Resolves when the worker listens; rejects when it ends first. */
	ready: Promise<void>;
	exit: Promise<number | null>;
}

/**
 * A worker as a real process (bun child.ts) with the jobs of ./definitions. The locks are short,
 * so that the job of a killed worker is taken over within a second or two.
 */
export function startTestWorker(options: {
	databaseUrl: string;
	redisUrl: string;
	prefix: string;
	/** Collects the process so that the test can kill what is left. */
	children?: ChildProcess[];
}): TestWorker {
	const child = spawn('bun', [childFile], {
		env: {
			...process.env,
			DATABASE_URL: options.databaseUrl,
			REDIS_URL: options.redisUrl,
			TEST_QUEUE_PREFIX: options.prefix,
			TEST_LOCK_MS: '1000',
			TEST_STALLED_MS: '500'
		},
		stdio: ['ignore', 'pipe', 'pipe']
	});
	options.children?.push(child);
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
