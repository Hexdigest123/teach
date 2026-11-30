import {
	countJobRunsByStatus,
	getJobRun,
	jobStatuses,
	listJobKinds,
	listJobRuns,
	type JobStatus
} from '@teach/db';
import { z } from 'zod';
import { requireAdmin } from '../auth/guard.ts';
import { audit, refuse, text, type LlmAdminDeps, type LlmAdminEvent } from './llm-shared.ts';

const idSchema = z.uuid();
const pageSize = 25;

export async function loadJobs(deps: LlmAdminDeps, event: LlmAdminEvent) {
	requireAdmin(event);
	const params = event.url.searchParams;
	const status = jobStatuses.find((candidate) => candidate === params.get('status'));
	const kinds = await listJobKinds(deps.db);
	const kind = kinds.find((candidate) => candidate === params.get('kind'));
	const cursor = params.get('cursor') ?? undefined;
	const [page, counts] = await Promise.all([
		listJobRuns(deps.db, { status, kind, cursor, limit: pageSize }),
		countJobRunsByStatus(deps.db)
	]);
	return {
		filters: { status: status ?? '', kind: kind ?? '' },
		kinds,
		counts: Object.fromEntries(jobStatuses.map((state) => [state, counts[state] ?? 0])) as Record<
			JobStatus,
			number
		>,
		// Never the input: it can hold what a learner wrote.
		jobs: page.items.map((job) => ({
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
		hasPrevious: cursor !== undefined,
		nextCursor: page.nextCursor,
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
	const result = await deps.jobs().enqueue(run.kind, input, {
		entityId: run.entityId,
		courseId: run.courseId,
		userId: run.userId
	});
	await audit(deps, event, admin, {
		action: 'job.retry',
		entityType: 'job_run',
		entityId: run.id,
		detail: { kind: run.kind, previousError: run.error?.slice(0, 200) ?? null, outcome: result.outcome }
	});
	return { form: 'retry', done: true, kind: run.kind, outcome: result.outcome } as const;
}
