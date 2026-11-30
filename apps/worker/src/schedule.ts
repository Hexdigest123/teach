import type { Db } from '@teach/db';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem } from '@teach/jobs/queue';
import type { Logger } from './log';

export interface DailyJobs {
	stop(): Promise<void>;
}

/** The date of `now` in UTC, as the day a daily job is for. */
export const dayOf = (now: Date): string => now.toISOString().slice(0, 10);

/**
 * Asks for the daily jobs: once at the start and then every hour, so that a worker that was
 * down at midnight catches up. The day is the key of the work, which makes it one run per day
 * however many workers or checks ask.
 */
export function startDailyJobs(options: {
	db: Db;
	redisUrl: string;
	log: Logger;
	now?: () => Date;
	everyMs?: number;
}): DailyJobs {
	const system = createJobSystem({
		db: options.db,
		redisUrl: options.redisUrl,
		definitions: jobDefinitions
	});
	const now = options.now ?? (() => new Date());
	const ask = async (): Promise<void> => {
		const day = dayOf(now());
		try {
			await system.enqueue('handwriting.retention', { day }, { entityId: day });
		} catch {
			options.log.error('daily_jobs_failed', { kind: 'handwriting.retention' });
		}
		try {
			await system.enqueue('account.export.sweep', { day }, { entityId: day });
		} catch {
			options.log.error('daily_jobs_failed', { kind: 'account.export.sweep' });
		}
	};
	void ask();
	const timer = setInterval(() => void ask(), options.everyMs ?? 60 * 60 * 1000);
	timer.unref();
	return {
		async stop() {
			clearInterval(timer);
			await system.close();
		}
	};
}
