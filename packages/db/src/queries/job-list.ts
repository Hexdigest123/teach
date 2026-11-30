import { and, asc, count, desc, eq, ilike, or, type SQL } from 'drizzle-orm';
import type { Executor } from '../client';
import { jobRun, type JobStatus } from '../schema';
import { containsPattern } from './search';
import { placePage, type TablePage, type TableRequest } from './table';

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

export const jobSorts = ['createdAt', 'kind', 'status', 'attemptCount', 'finishedAt'] as const;
export type JobSort = (typeof jobSorts)[number];

export interface JobTableFilter extends TableRequest<JobSort> {
	status?: JobStatus;
	kind?: string;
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

/**
 * Job runs, searched (kind, entity, error), filtered by status and kind, ordered and paged as a
 * table of the app asks. The newest come first unless the order says otherwise.
 */
export async function queryJobTable(
	db: Executor,
	filter: JobTableFilter = {}
): Promise<TablePage<JobListItem>> {
	const search = filter.search?.trim() ?? '';
	const where = and(
		filter.status === undefined ? undefined : eq(jobRun.status, filter.status),
		filter.kind === undefined ? undefined : eq(jobRun.kind, filter.kind),
		search === ''
			? undefined
			: or(
					ilike(jobRun.kind, containsPattern(search)),
					ilike(jobRun.entityId, containsPattern(search)),
					ilike(jobRun.error, containsPattern(search))
				)
	);
	const [counted] = await db.select({ total: count() }).from(jobRun).where(where);
	const total = counted?.total ?? 0;
	const { page, pageSize, offset } = placePage(filter, total);

	const direction =
		filter.direction ?? (filter.sort === 'kind' || filter.sort === 'status' ? 'asc' : 'desc');
	const order = direction === 'asc' ? asc : desc;
	const orderBy: SQL[] = (() => {
		switch (filter.sort) {
			case 'kind':
				return [order(jobRun.kind)];
			case 'status':
				return [order(jobRun.status)];
			case 'attemptCount':
				return [order(jobRun.attemptCount)];
			case 'finishedAt':
				return [order(jobRun.finishedAt)];
			default:
				return [order(jobRun.createdAt)];
		}
	})();

	const rows = await db
		.select(columns)
		.from(jobRun)
		.where(where)
		.orderBy(...orderBy, desc(jobRun.id))
		.limit(pageSize)
		.offset(offset);
	return {
		items: rows.map((row) => ({ ...row, status: row.status as JobStatus })),
		total,
		page,
		pageSize
	};
}

/** The kinds that have a row, for the filter of the list. */
export async function listJobKinds(db: Executor): Promise<string[]> {
	const rows = await db
		.select({ kind: jobRun.kind })
		.from(jobRun)
		.groupBy(jobRun.kind)
		.orderBy(asc(jobRun.kind));
	return rows.map((row) => row.kind);
}
