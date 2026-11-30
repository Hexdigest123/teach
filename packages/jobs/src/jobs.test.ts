import { getJobRun } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { Redis } from 'ioredis';
import fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineJob, defineJobs } from './definition';
import { channelsOfJob, compareEventIds, parseChannel, parseEventMessage } from './events';
import { canonicalJson, inputHash } from './hash';
import { createJobSystem, type JobSystem } from './queue';
import { parseEnv } from '@teach/config';

const echo = defineJob({
	kind: 'test.echo',
	queue: 'mail',
	entityType: 'test',
	input: z.object({ token: z.string(), n: z.number().int().default(1) })
});
const definitions = defineJobs(echo);

describe('the hash of an input', () => {
	it('does not depend on the order of the keys', () => {
		expect(inputHash({ a: 1, b: { c: 2, d: [1, 2] } })).toBe(
			inputHash({ b: { d: [1, 2], c: 2 }, a: 1 })
		);
		expect(canonicalJson({ b: 1, a: undefined, c: 'x' })).toBe('{"b":1,"c":"x"}');
	});

	it('differs for inputs that differ', () => {
		expect(inputHash({ a: 1 })).not.toBe(inputHash({ a: 2 }));
		expect(inputHash([1, 2])).not.toBe(inputHash([2, 1]));
		expect(inputHash({ a: '1' })).not.toBe(inputHash({ a: 1 }));
	});

	it('is the same for any shuffling of the keys of any object', () => {
		fc.assert(
			fc.property(fc.dictionary(fc.string(), fc.jsonValue()), (record) => {
				const reversed = Object.fromEntries(Object.entries(record).reverse());
				expect(inputHash(record)).toBe(inputHash(reversed));
			})
		);
	});
});

describe('the registry', () => {
	it('refuses two jobs of one kind and bad retry policies', () => {
		expect(() => defineJobs(echo, echo)).toThrow('two jobs are called test.echo');
		const spec = { kind: 'x', queue: 'mail', entityType: 'x', input: z.object({}) } as const;
		expect(() => defineJob({ ...spec, retry: { attempts: 0 } })).toThrow(RangeError);
		expect(() => defineJob({ ...spec, retry: { delayMs: -1 } })).toThrow(RangeError);
	});
});

describe('the channels', () => {
	it('are the person and the course of a job', () => {
		const user = crypto.randomUUID();
		const course = crypto.randomUUID();
		expect(channelsOfJob({ userId: user, courseId: course })).toEqual([
			`user:${user}`,
			`course:${course}`
		]);
		expect(channelsOfJob({ userId: null, courseId: null })).toEqual([]);
		expect(parseChannel(`user:${user}`)).toEqual({ scope: 'user', id: user });
		expect(parseChannel(`team:${user}`)).toBeUndefined();
	});

	it('order the ids of the log by time, then by sequence', () => {
		expect(compareEventIds('9-0', '10-0')).toBeLessThan(0);
		expect(compareEventIds('10-2', '10-10')).toBeLessThan(0);
		expect(compareEventIds('10-2', '10-2')).toBe(0);
		expect(parseEventMessage('{"id":"1-0","type":"a","data":{}}')).toEqual({
			id: '1-0',
			type: 'a',
			data: {}
		});
		expect(parseEventMessage('{"id":"nope","type":"a","data":{}}')).toBeUndefined();
		expect(parseEventMessage('not json')).toBeUndefined();
	});
});

describe('enqueue', () => {
	let database: TestDatabase;
	let redis: Redis;
	let system: JobSystem;
	const prefix = `bull-test-${crypto.randomUUID().slice(0, 8)}`;

	beforeAll(async () => {
		database = await createTestDatabase();
		const { REDIS_URL } = parseEnv(process.env, ['REDIS_URL']);
		const url = new URL(REDIS_URL);
		url.pathname = '/10';
		redis = new Redis(url.href);
		system = createJobSystem({ db: database.db, redisUrl: url.href, definitions, prefix });
	});

	afterAll(async () => {
		await system.close();
		let cursor = '0';
		do {
			const [next, found] = await redis.scan(cursor, 'MATCH', `${prefix}:*`, 'COUNT', 500);
			cursor = next;
			if (found.length > 0) await redis.unlink(...found);
		} while (cursor !== '0');
		redis.disconnect();
		await database.drop();
	});

	it('records one row and one job for the same work, however the input is written', async () => {
		const entityId = crypto.randomUUID();
		const first = await system.enqueue('test.echo', { token: 'a' }, { entityId });
		const second = await system.enqueue('test.echo', { n: 1, token: 'a' }, { entityId });
		expect(first.outcome).toBe('queued');
		expect(second).toMatchObject({ outcome: 'pending', jobRunId: first.jobRunId });
		expect(await system.queue('mail').getJobCountByTypes('waiting')).toBeGreaterThanOrEqual(1);
		const rows = await database.pool.query(
			'select count(*)::int as n from job_run where entity_id = $1',
			[entityId]
		);
		expect(rows.rows[0]).toEqual({ n: 1 });
	});

	it('makes another run for another input or another entity', async () => {
		const entityId = crypto.randomUUID();
		const a = await system.enqueue('test.echo', { token: 'a' }, { entityId });
		const b = await system.enqueue('test.echo', { token: 'b' }, { entityId });
		const c = await system.enqueue('test.echo', { token: 'a' }, { entityId: crypto.randomUUID() });
		expect(new Set([a.jobRunId, b.jobRunId, c.jobRunId]).size).toBe(3);
	});

	it('does not repeat work that has succeeded, and runs failed work again', async () => {
		const entityId = crypto.randomUUID();
		const first = await system.enqueue('test.echo', { token: 'done' }, { entityId });
		await database.pool.query("update job_run set status = 'succeeded' where id = $1", [
			first.jobRunId
		]);
		expect(await system.enqueue('test.echo', { token: 'done' }, { entityId })).toMatchObject({
			outcome: 'done',
			jobRunId: first.jobRunId
		});

		const other = await system.enqueue('test.echo', { token: 'bad' }, { entityId });
		await database.pool.query(
			"update job_run set status = 'failed', error = 'x', finished_at = now() where id = $1",
			[other.jobRunId]
		);
		await system.queue('mail').remove(other.jobRunId);
		const again = await system.enqueue('test.echo', { token: 'bad' }, { entityId });
		expect(again).toMatchObject({ outcome: 'queued', jobRunId: other.jobRunId });
		expect((await getJobRun(database.db, other.jobRunId))?.status).toBe('queued');
	});

	it('refuses a kind that is not registered and an input that does not fit', async () => {
		const entityId = crypto.randomUUID();
		await expect(system.enqueue('test.nothing', {}, { entityId })).rejects.toThrow('unknown');
		await expect(system.enqueue('test.echo', { token: 5 }, { entityId })).rejects.toThrow();
	});
});
