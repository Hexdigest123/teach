import { getJobRun, type JobRun } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import type { JobEventData, JobEventType } from '@teach/jobs/events';
import { DelayedError, UnrecoverableError } from 'bullmq';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { silentLogger } from './log';
import { createProcessor, type JobLike } from './process';
import { effectJob, flakyJob, testDefinitions, testHandlers } from './testing/definitions';
import { countEffects, insertRun, makeEffectTable } from './testing/support';

let database: TestDatabase;

beforeAll(async () => {
	database = await createTestDatabase();
	await makeEffectTable(database);
});
afterAll(async () => {
	await database.drop();
});

interface Heard {
	type: JobEventType;
	data: JobEventData;
}

function processor() {
	const heard: Heard[] = [];
	const run = createProcessor({
		db: database.db,
		definitions: testDefinitions,
		handlers: testHandlers,
		log: silentLogger,
		publish: (_run, type, data) => {
			heard.push({ type, data });
			return Promise.resolve();
		}
	});
	return { heard, run };
}

const jobFor = (run: JobRun, attemptsMade = 0, attempts = 3): JobLike => ({
	data: { jobRunId: run.id },
	attemptsMade,
	opts: { attempts }
});

describe('a job that has succeeded', () => {
	it('is not run again, and its effect happens once', async () => {
		const { run: process, heard } = processor();
		const row = await insertRun(database, effectJob, { token: 'a', steps: 2, stepMs: 0 });

		await process(jobFor(row));
		// The same job arrives again: added twice, or its worker died after the commit.
		await process(jobFor(row));
		await process(jobFor(row));

		const after = await getJobRun(database.db, row.id);
		expect(after?.status).toBe('succeeded');
		expect(after?.attemptCount).toBe(1);
		expect(after?.finishedAt).not.toBeNull();
		expect(await countEffects(database, row.id)).toBe(1);
		// Started once; the listeners of the repeats hear the success again, never a new start.
		expect(heard.filter((event) => event.type === 'job.started')).toHaveLength(1);
		expect(heard.filter((event) => event.type === 'job.progress')).toHaveLength(2);
	});

	it('is committed once when two attempts run at the same time', async () => {
		const { run: process } = processor();
		const row = await insertRun(database, effectJob, { token: 'b', steps: 2, stepMs: 20 });
		await Promise.all([process(jobFor(row)), process(jobFor(row))]);
		expect(await countEffects(database, row.id)).toBe(1);
		expect((await getJobRun(database.db, row.id))?.status).toBe('succeeded');
	});

	it('is not undone by an error after its commit', async () => {
		const { run: process } = processor();
		const row = await insertRun(database, flakyJob, { token: 'c', failures: 0 });
		const failing = createProcessor({
			db: database.db,
			definitions: testDefinitions,
			handlers: {
				...testHandlers,
				'test.flaky': async (context) => {
					await context.commit();
					throw new Error('after the commit');
				}
			},
			log: silentLogger,
			publish: async () => {}
		});
		await expect(failing(jobFor(row))).rejects.toThrow('after the commit');
		expect((await getJobRun(database.db, row.id))?.status).toBe('succeeded');
		await process(jobFor(row, 1));
		expect((await getJobRun(database.db, row.id))?.attemptCount).toBe(1);
	});
});

describe('a job that fails', () => {
	it('goes back to queued with the error while attempts are left, and is counted', async () => {
		const { run: process, heard } = processor();
		const row = await insertRun(database, flakyJob, { token: 'd', failures: 1 });

		await expect(process(jobFor(row, 0))).rejects.toThrow('flaky on purpose');
		const retrying = await getJobRun(database.db, row.id);
		expect(retrying?.status).toBe('queued');
		expect(retrying?.error).toBe('Error: flaky on purpose');
		expect(retrying?.attemptCount).toBe(1);

		await process(jobFor(row, 1));
		const done = await getJobRun(database.db, row.id);
		expect(done?.status).toBe('succeeded');
		expect(done?.attemptCount).toBe(2);
		expect(done?.error).toBeNull();
		expect(heard.map((event) => event.type)).toEqual([
			'job.started',
			'job.retrying',
			'job.started',
			'job.succeeded'
		]);
	});

	it('is failed for good on the last attempt, with the error and the end time', async () => {
		const { run: process, heard } = processor();
		const row = await insertRun(database, flakyJob, { token: 'e', failures: 5 });

		await expect(process(jobFor(row, 2, 3))).rejects.toThrow('flaky on purpose');
		const failed = await getJobRun(database.db, row.id);
		expect(failed?.status).toBe('failed');
		expect(failed?.error).toBe('Error: flaky on purpose');
		expect(failed?.finishedAt).not.toBeNull();
		expect(heard.at(-1)?.type).toBe('job.failed');

		// A failed row that arrives again does nothing.
		await process(jobFor(row, 0));
		expect((await getJobRun(database.db, row.id))?.attemptCount).toBe(1);
	});

	it('is not retried when the row is missing or the kind has no handler', async () => {
		const { run: process } = processor();
		await expect(
			process({ data: { jobRunId: crypto.randomUUID() }, attemptsMade: 0, opts: { attempts: 3 } })
		).rejects.toBeInstanceOf(UnrecoverableError);

		const orphan = await insertRun(database, effectJob, { token: 'f' });
		await database.pool.query("update job_run set kind = 'test.unknown' where id = $1", [
			orphan.id
		]);
		await expect(process(jobFor(orphan))).rejects.toBeInstanceOf(UnrecoverableError);
		expect((await getJobRun(database.db, orphan.id))?.status).toBe('failed');
	});

	it('is failed for good when the stored input no longer fits the definition', async () => {
		const { run: process } = processor();
		const row = await insertRun(database, flakyJob, { token: 'g', failures: 0 });
		await database.pool.query(
			`update job_run set input = '{"schema_version":1,"token":5}' where id = $1`,
			[row.id]
		);
		await expect(process(jobFor(row))).rejects.toBeInstanceOf(UnrecoverableError);
		expect((await getJobRun(database.db, row.id))?.status).toBe('failed');
	});
});

describe('a job whose wait for a batch is interrupted by a shutdown', () => {
	it('goes back to the queue as delayed, without an attempt used up or an error written', async () => {
		const row = await insertRun(database, flakyJob, { token: 'interrupted', failures: 0 });
		const interrupted = new Error('The wait for a batch was interrupted by a shutdown');
		interrupted.name = 'BatchWaitInterrupted';
		const process = createProcessor({
			db: database.db,
			definitions: testDefinitions,
			handlers: { ...testHandlers, 'test.flaky': () => Promise.reject(interrupted) },
			log: silentLogger,
			publish: async () => {}
		});
		const moved: { at: number; token?: string }[] = [];
		const job: JobLike = {
			...jobFor(row),
			moveToDelayed: (at, token) => {
				moved.push({ at, token });
				return Promise.resolve();
			}
		};
		await expect(process(job, 'lock-token')).rejects.toBeInstanceOf(DelayedError);
		expect(moved).toEqual([{ at: expect.any(Number) as number, token: 'lock-token' }]);
		const after = await getJobRun(database.db, row.id);
		expect(after?.status).toBe('running');
		expect(after?.error).toBeNull();
	});
});
