import { parseEnv } from '@teach/config';
import { createDb } from '@teach/db';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem } from '@teach/jobs/queue';
import { jsonLogger, type Logger } from '../log';

/** The quarter of an hour of a moment in UTC, as `2026-12-01T17:15`. */
export function reminderSlot(at: Date): string {
	const quarter = Math.floor(at.getUTCMinutes() / 15) * 15;
	return `${at.toISOString().slice(0, 14)}${String(quarter).padStart(2, '0')}`;
}

/**
 * Asks for one reminder sweep for every quarter of an hour. The slot is the idempotency key, so
 * two workers, or a restart in the middle of a slot, still make one sweep. A sweep that was missed
 * while the worker was down is not made up: the next slot sends the reminder of the day when the
 * person's time is still within three hours.
 */
export function startReminderTicker(log: Logger = jsonLogger, intervalMs = 60_000): () => void {
	const env = parseEnv(process.env, ['DATABASE_URL', 'REDIS_URL']);
	const handle = createDb(env.DATABASE_URL);
	const system = createJobSystem({
		db: handle.db,
		redisUrl: env.REDIS_URL,
		definitions: jobDefinitions
	});
	let last = '';
	const tick = async () => {
		const slot = reminderSlot(new Date());
		if (slot === last) return;
		last = slot;
		try {
			await system.enqueue('reminder.sweep', { slot }, { entityId: slot });
		} catch (error) {
			last = '';
			log.error('reminder_tick_failed', { error: error instanceof Error ? error.name : 'unknown' });
		}
	};
	void tick();
	const timer = setInterval(() => void tick(), intervalMs);
	timer.unref();
	return () => {
		clearInterval(timer);
		void system.close().then(() => handle.close());
	};
}
