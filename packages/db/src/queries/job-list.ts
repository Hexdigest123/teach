import { and, desc, eq, lt, or, sql, type SQL } from 'drizzle-orm';
import type { Executor } from '../client';
import { jobRun, type JobStatus } from '../schema';

/** A row of the admin's job list. The input is left out: it can hold what a learner wrote. */
export interface JobListItem {
	id: string;
	kind: string;
	queue: string;
	status: JobStatus;
	entityType: string;
	entityId: string;
	courseId: string | null;
	attemptCount: number;
	error: string | null;
	costMicroUsd: number;
	createdAt: Date;
	startedAt: Date | null;
	finishedAt: Date | null;
}

export interface JobListFilter {
	status?: JobStatus;
	kind?: string;
	/** The `cursor` of the previous page. */
	cursor?: string;
	limit?: number;
}

export interface JobListPage {
	items: JobListItem[];
	nextCursor: string | null;
}

const columns = {
	id: jobRun.id,
	kind: jobRun.kind,
	queue: jobRun.queue,
	status: jobRun.status,
	entityType: jobRun.entityType,
	entityId: jobRun.entityId,
	courseId: jobRun.courseId,
	attemptCount: jobRun.attemptCount,
	error: jobRun.error,
	costMicroUsd: jobRun.costMicroUsd,
	createdAt: jobRun.createdAt,
	startedAt: jobRun.startedAt,
	finishedAt: jobRun.finishedAt
};

function encodeCursor(row: { createdAt: Date; id: string }): string {
	return `${row.createdAt.getTime()}_${row.id}`;
}

function decodeCursor(cursor: string): { at: Date; id: string } | undefined {
	const [millis, id] = cursor.split('_');
	const at = new Date(Number(millis));
	if (!id || Number.isNaN(at.getTime())) return undefined;
	return { at, id };
}

/** Job runs, newest first, one page at a time. Failed ones can be filtered to retry them. */
export async function listJobRuns(db: Executor, filter: JobListFilter = {}): Promise<JobListPage> {
	const limit = Math.min(Math.max(filter.limit ?? 25, 1), 100);
	const where: (SQL | undefined)[] = [];
	if (filter.status) where.push(eq(jobRun.status, filter.status));
	if (filter.kind) where.push(eq(jobRun.kind, filter.kind));
	const cursor = filter.cursor === undefined ? undefined : decodeCursor(filter.cursor);
	if (cursor) {
		where.push(
			or(
				lt(jobRun.createdAt, cursor.at),
				and(eq(jobRun.createdAt, cursor.at), lt(jobRun.id, cursor.id))
			)
		);
	}
	const rows = await db
		.select(columns)
		.from(jobRun)
		.where(and(...where))
		.orderBy(desc(jobRun.createdAt), desc(jobRun.id))
		.limit(limit + 1);
	const items = rows.slice(0, limit).map((row) => ({ ...row, status: row.status as JobStatus }));
	const last = items.at(-1);
	return {
		items,
		nextCursor: rows.length > limit && last ? encodeCursor(last) : null
	};
}

/** The kinds that have a row, for the filter of the list. */
export async function listJobKinds(db: Executor): Promise<string[]> {
	const rows = await db
		.select({ kind: jobRun.kind })
		.from(jobRun)
		.groupBy(jobRun.kind)
		.orderBy(sql`${jobRun.kind} asc`);
	return rows.map((row) => row.kind);
}
