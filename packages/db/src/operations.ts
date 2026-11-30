import { sql } from 'drizzle-orm';
import type { Executor } from './client';

export interface QueueDepth {
	queue: string;
	/** Jobs that wait for a worker. */
	queued: number;
	/** Jobs a worker is on. */
	running: number;
	/** How long the oldest waiting job has waited, in whole seconds; null when none waits. */
	oldestQueuedSeconds: number | null;
	/** Jobs that failed for good, and jobs that succeeded, in the hour up to `now`. */
	failedLastHour: number;
	succeededLastHour: number;
}

/**
 * The state of the queues as `job_run` records them, which mirrors BullMQ and survives a loss of
 * Redis: how many jobs wait, how long the oldest has waited, and how many ended well or badly in the
 * last hour. One entry for each queue that has anything to show. The monitoring reads it.
 */
export async function queueDepth(db: Executor, now: Date): Promise<QueueDepth[]> {
	const result = await db.execute<{
		queue: string;
		queued: string;
		running: string;
		oldest: string | null;
		failed: string;
		succeeded: string;
	}>(sql`
		select
			queue,
			count(*) filter (where status = 'queued') as queued,
			count(*) filter (where status = 'running') as running,
			floor(extract(epoch from (${now.toISOString()}::timestamptz - min(created_at) filter (where status = 'queued')))) as oldest,
			count(*) filter (where status = 'failed' and coalesce(finished_at, updated_at) > ${now.toISOString()}::timestamptz - interval '1 hour') as failed,
			count(*) filter (where status = 'succeeded' and coalesce(finished_at, updated_at) > ${now.toISOString()}::timestamptz - interval '1 hour') as succeeded
		from job_run
		where status in ('queued', 'running')
			or coalesce(finished_at, updated_at) > ${now.toISOString()}::timestamptz - interval '1 hour'
		group by queue
		order by queue`);
	return result.rows.map((row) => ({
		queue: row.queue,
		queued: Number(row.queued),
		running: Number(row.running),
		oldestQueuedSeconds: row.oldest === null ? null : Math.max(0, Number(row.oldest)),
		failedLastHour: Number(row.failed),
		succeededLastHour: Number(row.succeeded)
	}));
}
