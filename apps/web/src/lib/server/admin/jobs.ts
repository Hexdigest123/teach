import {
	countJobRunsByStatus,
	getJobRun,
	jobSorts,
	jobStatuses,
	listJobKinds,
	queryJobTable,
	type JobSort,
	type JobStatus
} from '@teach/db';
import { z } from 'zod';
import { finishView, readTableState, type TableSpec } from '../../table-query.ts';
import { requireAdmin } from '../auth/guard.ts';
import { audit, refuse, text, type LlmAdminDeps, type LlmAdminEvent } from './llm-shared.ts';

const idSchema = z.uuid();
const queryText = 200;

export const jobStates = jobStatuses;

/** What the address of the job table can say. */
export const jobTable = {
	sorts: jobSorts,
	// The newest first: what just failed is on top.
	defaultSort: { column: 'createdAt', direction: 'desc' },
	defaultPageSize: 25,
	searchLength: queryText,
	filters: {
		status: (value: string) => jobStatuses.find((state) => state === value),
		kind: (value: string) => (value !== '' && value.length <= 80 ? value : undefined)
	}
} as const satisfies TableSpec<JobSort, 'status' | 'kind'>;

export async function loadJobs(deps: LlmAdminDeps, event: LlmAdminEvent) {
	requireAdmin(event);
	const state = readTableState(event.url.searchParams, jobTable);
	const status = jobStatuses.find((candidate) => candidate === state.filters.status);

	let page: Awaited<ReturnType<typeof queryJobTable>> | null = null;
	let kinds: string[] = [];
	let counts: Partial<Record<JobStatus, number>> = {};
	try {
		[page, kinds, counts] = await Promise.all([
			queryJobTable(deps.db, {
				search: state.q,
				sort: state.sort,
				direction: state.direction,
				page: state.page,
				pageSize: state.pageSize,
				status,
				kind: state.filters.kind === '' ? undefined : state.filters.kind
			}),
			listJobKinds(deps.db),
			countJobRunsByStatus(deps.db)
		]);
	} catch (error) {
		// The kind of error alone: a message could hold what was searched for.
		console.error(
			JSON.stringify({
				level: 'error',
				event: 'job_table_failed',
				reason: error instanceof Error ? error.name : 'unknown'
			})
		);
	}
	return {
		table: finishView(state, page?.total ?? 0, page?.page ?? 1),
		failed: page === null,
		kinds,
		counts: Object.fromEntries(jobStatuses.map((value) => [value, counts[value] ?? 0])) as Record<
			JobStatus,
			number
		>,
		// Never the input: it can hold what a learner wrote.
		jobs: (page?.items ?? []).map((job) => ({
			id: job.id,
			kind: job.kind,
			queue: job.queue,
			status: job.status,
			entityType: job.entityType,
			entityId: job.entityId,
			attempts: job.attemptCount,
			error: job.error,
			costMicroUsd: job.costMicroUsd,
			createdAt: job.createdAt.toISOString(),
			startedAt: job.startedAt?.toISOString() ?? null,
			finishedAt: job.finishedAt?.toISOString() ?? null
		})),
		timeZone: event.locals.user?.timeZone ?? 'UTC'
	};
}

export type JobForm = 'retry';

/**
 * Puts a failed job back into its queue. The same work is the same row, so the history stays
 * and the attempts count on. Only a failed job can be retried; every retry is audited.
 */
export async function retryJobAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	const data = await event.request.formData();
	const id = idSchema.safeParse(text(data, 'id'));
	if (!id.success) return refuse('retry', 'invalid_form');
	const run = await getJobRun(deps.db, id.data);
	if (!run) return refuse('retry', 'not_found');
	if (run.status !== 'failed') return refuse('retry', 'not_failed', { id: run.id });

	const { schema_version: _version, ...input } = run.input;
	void _version;
	let result;
	try {
		result = await deps.jobs().enqueue(run.kind, input, {
			entityId: run.entityId,
			courseId: run.courseId,
			userId: run.userId
		});
	} catch {
		// A kind that no definition knows any more, or an input that the definition refuses now.
		return refuse('retry', 'failed', { id: run.id });
	}
	await audit(deps, event, admin, {
		action: 'job.retry',
		entityType: 'job_run',
		entityId: run.id,
		detail: {
			kind: run.kind,
			previousError: run.error?.slice(0, 200) ?? null,
			outcome: result.outcome
		}
	});
	return { form: 'retry', done: true, kind: run.kind, outcome: result.outcome } as const;
}
