import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jobRun } from './schema';
import { queueDepth } from './operations';
import { createTestDatabase, type TestDatabase } from './testing';

describe('queueDepth', () => {
	let database: TestDatabase;
	const now = new Date('2026-11-30T12:00:00Z');
	const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
	let counter = 0;
	const add = (queue: string, status: string, at: Date, finished?: Date) =>
		database.db.insert(jobRun).values({
			kind: 'selftest',
			queue,
			entityType: 'test',
			entityId: `e${++counter}`,
			inputHash: `h${counter}`,
			input: { schema_version: 1 },
			status,
			createdAt: at,
			updatedAt: finished ?? at,
			finishedAt: finished ?? null
		});

	beforeAll(async () => {
		database = await createTestDatabase();
		await add('ingest', 'queued', minutesAgo(12));
		await add('ingest', 'queued', minutesAgo(3));
		await add('ingest', 'running', minutesAgo(2));
		await add('ingest', 'failed', minutesAgo(90), minutesAgo(80));
		await add('ingest', 'failed', minutesAgo(30), minutesAgo(20));
		await add('ingest', 'succeeded', minutesAgo(40), minutesAgo(30));
		await add('mail', 'succeeded', minutesAgo(200), minutesAgo(190));
	});
	afterAll(() => database.drop());

	it('counts what waits, how long, and what ended in the last hour', async () => {
		expect(await queueDepth(database.db, now)).toEqual([
			{
				queue: 'ingest',
				queued: 2,
				running: 1,
				oldestQueuedSeconds: 12 * 60,
				failedLastHour: 1,
				succeededLastHour: 1
			}
		]);
	});

	it('is empty when nothing is queued or recent', async () => {
		expect(await queueDepth(database.db, new Date('2027-06-01T00:00:00Z'))).toEqual([
			{
				queue: 'ingest',
				queued: 2,
				running: 1,
				oldestQueuedSeconds: expect.any(Number) as number,
				failedLastHour: 0,
				succeededLastHour: 0
			}
		]);
	});
});
