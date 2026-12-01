import { eq, sql } from 'drizzle-orm';
import type { Db } from '../client';
import { addCourseMember } from '../queries/course-member';
import { saveEnrollmentSettings } from '../queries/enrollment';
import { joinBoard } from '../queries/sharing';
import { courseMember, user } from '../schema';

/** Real seconds become simulated ones: a day that runs for 20 seconds took about 7 minutes. */
export const DAY_STRETCH = 20;

/**
 * Moves the rows a learner's simulated day wrote since `since` onto the day that begins at
 * `base`, keeping their order and stretching the gaps between them. `log` is what the answers
 * and the sessions wrote; `game` what the summary counted afterwards. For seeds only: the
 * database stamps these rows itself, so a simulated day runs in real time first.
 */
export async function moveLearnerDay(
	db: Db,
	userId: string,
	since: Date,
	base: Date,
	tables: 'log' | 'game'
): Promise<void> {
	const from = since.toISOString();
	const to = base.toISOString();
	const shifted = (column: string) =>
		sql`${to}::timestamptz + (${sql.identifier(column)} - ${from}::timestamptz) * ${DAY_STRETCH}`;
	const moved = (column: string) => sql`${sql.identifier(column)} = ${shifted(column)}`;
	const movedOrNull = (column: string) =>
		sql`${sql.identifier(column)} = case when ${sql.identifier(column)} is null then null else ${shifted(column)} end`;
	await db.transaction(async (tx) => {
		// The attempt log is append-only (a trigger refuses updates). Moving a simulated day is the
		// one place where it is rewritten on purpose; triggers are off for this transaction only,
		// which needs a superuser, as the development database has.
		try {
			await tx.execute(sql`set local session_replication_role = replica`);
		} catch (caught) {
			throw new Error(
				'Moving simulated days needs a database user that may turn off triggers (a superuser); seed a development database.',
				{ cause: caught }
			);
		}
		if (tables === 'log') {
			await tx.execute(sql`update attempt set ${moved('submitted_at')}, ${moved('created_at')}
				where user_id = ${userId} and created_at >= ${from}::timestamptz`);
			await tx.execute(sql`update verdict v
				set created_at = ${to}::timestamptz + (v.created_at - ${from}::timestamptz) * ${DAY_STRETCH}
				from attempt a where v.attempt_id = a.id and a.user_id = ${userId} and v.created_at >= ${from}::timestamptz`);
			await tx.execute(sql`update study_session set ${moved('started_at')}, ${moved('created_at')},
					${moved('updated_at')}, ${movedOrNull('ended_at')}, ${movedOrNull('finished_at')}
				where user_id = ${userId} and created_at >= ${from}::timestamptz`);
			await tx.execute(sql`update item_exposure set ${moved('seen_at')}
				where user_id = ${userId} and seen_at >= ${from}::timestamptz`);
		} else {
			await tx.execute(sql`update xp_event set ${moved('created_at')}
				where user_id = ${userId} and created_at >= ${from}::timestamptz`);
			// A badge is awarded at the simulated time of what earned it; only its row is new.
			await tx.execute(sql`update badge_award set ${moved('created_at')}
				where user_id = ${userId} and created_at >= ${from}::timestamptz`);
		}
	});
}

export interface SeedLearner {
	name: string;
	email: string;
	dailyMinutes: number;
	board: boolean;
}

/**
 * An account for a simulated learner (made once, found again on the next run), a learner of the
 * course with an exam date, and on the board if asked.
 */
export async function ensureSeedLearner(
	db: Db,
	courseId: string,
	learner: SeedLearner,
	examDate: string
): Promise<string> {
	await db
		.insert(user)
		.values({
			name: learner.name,
			email: learner.email,
			emailVerified: true,
			locale: 'de',
			timeZone: 'Europe/Berlin'
		})
		.onConflictDoNothing();
	const [person] = await db.select({ id: user.id }).from(user).where(eq(user.email, learner.email));
	const id = person!.id;
	const [member] = await db
		.select({ userId: courseMember.userId })
		.from(courseMember)
		.where(sql`${courseMember.courseId} = ${courseId} and ${courseMember.userId} = ${id}`);
	if (member === undefined) await addCourseMember(db, courseId, id, 'learner');
	await enrollForSeed(db, courseId, id, { ...learner, examDate });
	return id;
}

/** The exam date and the daily minutes of a seeded learner, and the board if asked. */
export async function enrollForSeed(
	db: Db,
	courseId: string,
	userId: string,
	settings: { examDate: string; dailyMinutes: number; board: boolean }
): Promise<void> {
	await saveEnrollmentSettings(db, userId, courseId, {
		examDate: settings.examDate,
		dailyMinutes: settings.dailyMinutes,
		targetRetention: 0.9,
		accent: 'blue'
	});
	if (settings.board) await joinBoard(db, courseId, userId);
}

/** The skills of a course that have an active task. */
export async function practicableSkills(db: Db, courseId: string): Promise<string[]> {
	const result = await db.execute(sql`select distinct s.skill_id from item_skill s
		join item i on i.id = s.item_id join skill k on k.id = s.skill_id
		where i.course_id = ${courseId} and i.status = 'active' and k.status <> 'retired'
		order by 1`);
	return (result.rows as { skill_id: string }[]).map((row) => row.skill_id);
}
