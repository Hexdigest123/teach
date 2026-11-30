import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { jobRun, type JobStatus, type Versioned } from '../schema';

export type JobRun = typeof jobRun.$inferSelect;

export interface NewJobRun {
	kind: string;
	queue: string;
	courseId?: string | null;
	userId?: string | null;
	entityType: string;
	entityId: string;
	inputHash: string;
	input: Versioned;
}

/** What a failed attempt leaves in the row: enough to find the cause, never a payload. */
const maxErrorLength = 1_000;

function clip(error: string): string {
	return error.length > maxErrorLength ? `${error.slice(0, maxErrorLength - 1)}…` : error;
}

export async function getJobRun(db: Executor, id: string): Promise<JobRun | undefined> {
	const rows = await db.select().from(jobRun).where(eq(jobRun.id, id)).limit(1);
	return rows[0];
}

/**
 * Records the work, or finds the row of the same work: the key is kind, entity and the hash of
 * the input. `created` is true for a new row. A row that exists is returned as it is, whatever
 * its status; the caller decides whether a failed one runs again.
 */
export async function insertJobRun(
	db: Executor,
	row: NewJobRun
): Promise<{ run: JobRun; created: boolean }> {
	const inserted = await db
		.insert(jobRun)
		.values({
			kind: row.kind,
			queue: row.queue,
			courseId: row.courseId ?? null,
			userId: row.userId ?? null,
			entityType: row.entityType,
			entityId: row.entityId,
			inputHash: row.inputHash,
			input: row.input
		})
		.onConflictDoNothing({ target: [jobRun.kind, jobRun.entityId, jobRun.inputHash] })
		.returning();
	if (inserted[0] !== undefined) return { run: inserted[0], created: true };

	const found = await db
		.select()
		.from(jobRun)
		.where(
			and(
				eq(jobRun.kind, row.kind),
				eq(jobRun.entityId, row.entityId),
				eq(jobRun.inputHash, row.inputHash)
			)
		)
		.limit(1);
	const run = found[0];
	if (run === undefined) throw new Error('job_run row vanished between insert and select');
	return { run, created: false };
}

/** Puts a failed row back to queued so that it can run again. Other statuses are left alone. */
export async function requeueFailedJobRun(db: Executor, id: string): Promise<JobRun | undefined> {
	const rows = await db
		.update(jobRun)
		.set({ status: 'queued', error: null, finishedAt: null })
		.where(and(eq(jobRun.id, id), eq(jobRun.status, 'failed')))
		.returning();
	return rows[0];
}

/**
 * An attempt starts. Counts it and marks the row running, unless the work has succeeded
 * already or failed for good: then it returns undefined and the attempt must do nothing.
 * A row that is already running (the worker before died) is taken over.
 */
export async function startJobRun(
	db: Executor,
	id: string,
	now: Date = new Date()
): Promise<JobRun | undefined> {
	const rows = await db
		.update(jobRun)
		.set({
			status: 'running',
			attemptCount: sql`${jobRun.attemptCount} + 1`,
			startedAt: now,
			finishedAt: null
		})
		.where(and(eq(jobRun.id, id), inArray(jobRun.status, ['queued', 'running'])))
		.returning();
	return rows[0];
}

/**
 * Marks the work succeeded. True for the one call that made the change, false when the row had
 * succeeded already. Run it in the transaction of the effect of the job and run the effect only
 * when it returns true: the effect then happens exactly once, however often the job started.
 */
export async function markJobRunSucceeded(
	db: Executor,
	id: string,
	now: Date = new Date()
): Promise<boolean> {
	const rows = await db
		.update(jobRun)
		.set({ status: 'succeeded', error: null, finishedAt: now })
		.where(and(eq(jobRun.id, id), inArray(jobRun.status, ['queued', 'running'])))
		.returning({ id: jobRun.id });
	return rows.length > 0;
}

/** An attempt failed and another one follows. */
export async function markJobRunRetrying(db: Executor, id: string, error: string): Promise<void> {
	await db
		.update(jobRun)
		.set({ status: 'queued', error: clip(error) })
		.where(and(eq(jobRun.id, id), eq(jobRun.status, 'running')));
}

/** The last attempt failed. */
export async function markJobRunFailed(
	db: Executor,
	id: string,
	error: string,
	now: Date = new Date()
): Promise<void> {
	await db
		.update(jobRun)
		.set({ status: 'failed', error: clip(error), finishedAt: now })
		.where(and(eq(jobRun.id, id), inArray(jobRun.status, ['queued', 'running'])));
}

/** Rows that should be in the queue: the ones the worker has not finished. */
export async function listUnfinishedJobRuns(db: Executor): Promise<JobRun[]> {
	return db
		.select()
		.from(jobRun)
		.where(inArray(jobRun.status, ['queued', 'running']))
		.orderBy(jobRun.createdAt);
}

export async function countJobRunsByStatus(
	db: Executor
): Promise<Partial<Record<JobStatus, number>>> {
	const rows = await db
		.select({ status: jobRun.status, count: sql<number>`count(*)::int` })
		.from(jobRun)
		.groupBy(jobRun.status);
	return Object.fromEntries(rows.map((row) => [row.status, row.count]));
}
