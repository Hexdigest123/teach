import { randomBytes } from 'node:crypto';
import { parseEnv } from '@teach/config';
import { insertJobRun, type JobRun } from '@teach/db';
import type { TestDatabase } from '@teach/db/testing';
import { inputHash, type AnyJobDefinition } from '@teach/jobs';
import { Redis } from 'ioredis';
import { createEffectTable } from './definitions';

/** Redis database 9 belongs to tests that empty their own keys; the development stack keeps to 0. */
export const testRedisDatabase = 9;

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
