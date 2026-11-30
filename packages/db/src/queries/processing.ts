import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { jobRun, llmCall, type JobStatus } from '../schema';

/** What the processing view reads of one job of the ingestion pipeline. */
export interface CourseJobRow {
	id: string;
	kind: string;
	entityType: string;
	entityId: string;
	status: JobStatus;
	attemptCount: number;
	error: string | null;
	costMicroUsd: number;
	startedAt: Date | null;
	finishedAt: Date | null;
	createdAt: Date;
	/** What the job works on, as stored: the retry enqueues it again. */
	input: Record<string, unknown>;
}

/** The jobs of the ingestion queue for a course, oldest first. At most a thousand. */
export async function courseJobRuns(db: Executor, courseId: string): Promise<CourseJobRow[]> {
	const rows = await db
		.select({
			id: jobRun.id,
			kind: jobRun.kind,
			entityType: jobRun.entityType,
			entityId: jobRun.entityId,
			status: jobRun.status,
			attemptCount: jobRun.attemptCount,
			error: jobRun.error,
			costMicroUsd: jobRun.costMicroUsd,
			startedAt: jobRun.startedAt,
			finishedAt: jobRun.finishedAt,
			createdAt: jobRun.createdAt,
			input: jobRun.input
		})
		.from(jobRun)
		.where(and(eq(jobRun.courseId, courseId), eq(jobRun.queue, 'ingest')))
		.orderBy(asc(jobRun.createdAt), asc(jobRun.id))
		.limit(1000);
	return rows as CourseJobRow[];
}

export interface CourseSpend {
	calls: number;
	inputTokens: number;
	outputTokens: number;
	costMicroUsd: number;
}

/** What the model calls made for a course have cost so far, from the call log. */
export async function courseSpend(db: Executor, courseId: string): Promise<CourseSpend> {
	const [row] = await db
		.select({
			calls: sql<string>`count(*)`,
			inputTokens: sql<string>`coalesce(sum(${llmCall.inputTokens}), 0)`,
			outputTokens: sql<string>`coalesce(sum(${llmCall.outputTokens}), 0)`,
			costMicroUsd: sql<string>`coalesce(sum(${llmCall.costMicroUsd}), 0)`
		})
		.from(llmCall)
		.where(eq(llmCall.courseId, courseId));
	return {
		calls: Number(row?.calls ?? 0),
		inputTokens: Number(row?.inputTokens ?? 0),
		outputTokens: Number(row?.outputTokens ?? 0),
		costMicroUsd: Number(row?.costMicroUsd ?? 0)
	};
}

/** Jobs of the ingestion queue for a course that are waiting or running, apart from one. */
export async function countOpenIngestJobs(
	db: Executor,
	courseId: string,
	exceptRunId?: string
): Promise<number> {
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(jobRun)
		.where(
			and(
				eq(jobRun.courseId, courseId),
				eq(jobRun.queue, 'ingest'),
				inArray(jobRun.status, ['queued', 'running']),
				exceptRunId === undefined ? undefined : ne(jobRun.id, exceptRunId)
			)
		);
	return row?.count ?? 0;
}

/** Jobs of the ingestion queue for a course that gave up. */
export async function countFailedIngestJobs(db: Executor, courseId: string): Promise<number> {
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(jobRun)
		.where(
			and(eq(jobRun.courseId, courseId), eq(jobRun.queue, 'ingest'), eq(jobRun.status, 'failed'))
		);
	return row?.count ?? 0;
}

/** When the newest job of the ingestion queue of a course was queued. */
export async function latestIngestJobAt(db: Executor, courseId: string): Promise<Date | undefined> {
	const [row] = await db
		.select({ at: sql<Date | null>`max(${jobRun.createdAt})` })
		.from(jobRun)
		.where(and(eq(jobRun.courseId, courseId), eq(jobRun.queue, 'ingest')));
	return row?.at ? new Date(row.at) : undefined;
}

/** Whether another run of the course's processed mail ended after `since`. */
export async function courseMailSentSince(
	db: Executor,
	courseId: string,
	since: Date,
	exceptRunId: string
): Promise<boolean> {
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(jobRun)
		.where(
			and(
				eq(jobRun.courseId, courseId),
				eq(jobRun.kind, 'mail.course-processed'),
				eq(jobRun.status, 'succeeded'),
				ne(jobRun.id, exceptRunId),
				sql`${jobRun.finishedAt} >= ${since.toISOString()}::timestamptz`
			)
		);
	return (row?.count ?? 0) > 0;
}

/** What the model calls of each kind of job have cost for a course, so far. */
export async function courseSpendByJobKind(
	db: Executor,
	courseId: string
): Promise<{ kind: string; calls: number; costMicroUsd: number }[]> {
	const rows = await db
		.select({
			kind: jobRun.kind,
			calls: sql<string>`count(*)`,
			cost: sql<string>`coalesce(sum(${llmCall.costMicroUsd}), 0)`
		})
		.from(llmCall)
		.innerJoin(jobRun, eq(jobRun.id, llmCall.jobRunId))
		.where(eq(llmCall.courseId, courseId))
		.groupBy(jobRun.kind);
	return rows.map((row) => ({
		kind: row.kind,
		calls: Number(row.calls),
		costMicroUsd: Number(row.cost)
	}));
}
