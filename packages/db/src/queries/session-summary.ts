import { sql } from 'drizzle-orm';
import type { Executor } from '../client';

/**
 * Whether no other finished session of the same person ended earlier on the same local day. The
 * summary uses it to tell the session that met the daily goal, and ticked the streak, from a
 * second one on the same day. A session that is not finished is never first.
 */
export async function isFirstFinishedOfDay(
	db: Executor,
	sessionId: string,
	timeZone: string
): Promise<boolean> {
	const result = await db.execute<{ first: boolean }>(sql`
		select not exists (
			select 1 from study_session earlier
			where earlier.user_id = s.user_id and earlier.id <> s.id
				and earlier.finished_at is not null
				and (earlier.finished_at at time zone ${timeZone})::date = (s.finished_at at time zone ${timeZone})::date
				and (earlier.finished_at, earlier.id) < (s.finished_at, s.id)
		) as first
		from study_session s
		where s.id = ${sessionId} and s.finished_at is not null
	`);
	return result.rows[0]?.first === true;
}
