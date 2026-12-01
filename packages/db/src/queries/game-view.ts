import {
	type DayFacts,
	type GameMode,
	localDay,
	composeSession,
	composerSkills,
	courseGraph,
	type PolicyParams,
	type SkillLast,
	type SkillStateRecord
} from '@teach/core';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import {
	attempt,
	course,
	enrollment,
	item,
	itemSkill,
	skillState,
	studySession,
	user
} from '../schema';
import { applyFinishedSession, rebuildGame, type GameOptions } from './game';
import { getPolicy } from './policy';
import { listSkillStates, loadCourseSnapshot } from './skill-state';

/*
 * What the screens of the game layer read. Everything here only reads, except that the forecast
 * rebuilds skill states of another policy version than the course's before it plans (as every
 * reader of them does): the forecast is the composer's plan for the moment, the rest is read off
 * the log and the stored game rows.
 */

/** What a course has waiting for a person, as the Today screen says it. */
export interface CourseForecast {
	/** Skills with a check due now, and the minutes those checks take. */
	dueCount: number;
	dueMinutes: number;
	/** New skills a session could start. */
	newSkills: number;
	/** The length of the session the composer would build now. */
	sessionMinutes: number;
	/** When the next check comes due, when none is due now. */
	nextDueAt: Date | null;
}

const EMPTY: CourseForecast = {
	dueCount: 0,
	dueMinutes: 0,
	newSkills: 0,
	sessionMinutes: 0,
	nextDueAt: null
};

const toRecord = (row: typeof skillState.$inferSelect): SkillStateRecord => ({
	skillId: row.skillId,
	status: row.status,
	fragile: row.fragile,
	expertise: row.expertise,
	stability: row.stability,
	difficulty: row.difficulty,
	dueAt: row.dueAt ? row.dueAt.getTime() : null,
	lastReviewAt: row.lastReviewAt ? row.lastReviewAt.getTime() : null,
	reps: row.reps,
	lapses: row.lapses,
	counters: row.counters
});

/**
 * The forecast of one course for one person: what the composer would plan at `now`. The
 * prerequisite graph is read as far as it is stored; until the graph tables exist every
 * available skill counts as introducible.
 */
export async function forecastCourse(
	db: Executor,
	userId: string,
	courseId: string,
	now: Date
): Promise<CourseForecast> {
	const [row] = await db
		.select({
			policyVersion: course.policyVersion,
			status: course.status,
			examDate: enrollment.examDate,
			targetRetention: enrollment.targetRetention,
			dailyMinutes: enrollment.dailyMinutes
		})
		.from(course)
		.leftJoin(enrollment, and(eq(enrollment.courseId, course.id), eq(enrollment.userId, userId)))
		.where(and(eq(course.id, courseId), isNull(course.deletedAt)))
		.limit(1);
	if (!row || row.status === 'archived') return EMPTY;
	const policy = await getPolicy(db, row.policyVersion);
	if (!policy) throw new Error(`policy version ${row.policyVersion} is not stored`);
	const params = policy.params as unknown as PolicyParams;

	const snapshot = await loadCourseSnapshot(db, courseId, {
		examDate: row.examDate ?? null,
		targetRetention: row.targetRetention ?? null
	});
	if (snapshot.skills.length === 0) return EMPTY;
	// Through the reader that rebuilds rows of another policy version than the course's.
	const states = await listSkillStates(db, userId, courseId);
	const availableRows = await db
		.selectDistinct({ skillId: itemSkill.skillId })
		.from(itemSkill)
		.innerJoin(item, eq(item.id, itemSkill.itemId))
		.where(
			and(
				eq(item.courseId, courseId),
				eq(itemSkill.role, 'primary'),
				eq(item.status, 'active'),
				inArray(
					itemSkill.skillId,
					snapshot.skills.map((s) => s.id)
				)
			)
		);
	const skills = composerSkills({
		course: snapshot,
		states: new Map(states.map((state) => [state.skillId, toRecord(state)])),
		available: new Set(availableRows.map((r) => r.skillId)),
		confusable: []
	});
	const plan = composeSession({
		now: now.getTime(),
		policy: params,
		skills,
		graph: courseGraph(snapshot),
		examDate: row.examDate ?? null,
		targetRetention: row.targetRetention ?? null,
		budgetMinutes: row.dailyMinutes ?? params.session.default_minutes
	});
	const future = states
		.filter((state) => state.dueAt !== null && state.dueAt.getTime() > now.getTime())
		.map((state) => state.dueAt!.getTime());
	return {
		dueCount: plan.due.count,
		dueMinutes: plan.due.minutes,
		newSkills: plan.introduced.length,
		sessionMinutes: plan.minutes,
		nextDueAt: plan.due.count === 0 && future.length > 0 ? new Date(Math.min(...future)) : null
	};
}

/** The days on which a person finished a session, from `fromDay` on, in their time zone. */
export async function listGoalDays(
	db: Executor,
	userId: string,
	timeZone: string,
	fromDay: string
): Promise<string[]> {
	const result = await db.execute<{ day: string }>(sql`
		select distinct to_char((finished_at at time zone ${timeZone})::date, 'YYYY-MM-DD') as day
		from study_session
		where user_id = ${userId} and finished_at is not null
			and (finished_at at time zone ${timeZone})::date >= ${fromDay}::date
		order by day
	`);
	return result.rows.map((row) => row.day);
}

/**
 * The days with at least one check due, reconstructed from the review log: from the day a
 * skill's next check was scheduled for until the day it was reviewed again, or until `today`.
 * Today and later are not included, the forecast says what is due then.
 */
export async function listDueDays(
	db: Executor,
	userId: string,
	timeZone: string,
	fromDay: string,
	today: string
): Promise<string[]> {
	const result = await db.execute<{ day: string }>(sql`
		with spans as (
			select
				(r.reviewed_at at time zone ${timeZone})::date + r.scheduled_days as first_day,
				coalesce(
					lead((r.reviewed_at at time zone ${timeZone})::date) over (
						partition by r.skill_id order by r.reviewed_at, r.id
					) - 1,
					${today}::date - 1
				) as last_day
			from review_log r
			where r.user_id = ${userId}
		)
		select distinct to_char(d::date, 'YYYY-MM-DD') as day
		from spans, generate_series(
			greatest(first_day, ${fromDay}::date), least(last_day, ${today}::date - 1), interval '1 day'
		) as d
		where first_day <= last_day
		order by day
	`);
	return result.rows.map((row) => row.day);
}

/**
 * The last attempt on each skill before `day`: when and how it ended. The quests read it to see
 * which of them can be reached.
 */
export async function listSkillLast(
	db: Executor,
	userId: string,
	timeZone: string,
	day: string
): Promise<SkillLast[]> {
	const result = await db.execute<{ outcome: SkillLast['outcome']; day: string }>(sql`
		select distinct on (coalesce(s.skill_id::text, a.item_id::text))
			a.outcome, to_char((a.submitted_at at time zone ${timeZone})::date, 'YYYY-MM-DD') as day
		from attempt a left join item_skill s on s.item_id = a.item_id and s.role = 'primary'
		where a.user_id = ${userId} and a.outcome <> 'pending'
			and (a.submitted_at at time zone ${timeZone})::date < ${day}::date
		order by coalesce(s.skill_id::text, a.item_id::text), a.submitted_at desc, a.id desc
	`);
	return result.rows;
}

/** How far the first session of a day has come: tasks planned, answered, and whether it was finished. */
export interface DayProgress {
	planned: number;
	answered: number;
	finished: boolean;
}

export async function loadDayProgress(
	db: Executor,
	userId: string,
	timeZone: string,
	day: string
): Promise<DayProgress | null> {
	const rows = await db
		.select({
			id: studySession.id,
			plan: studySession.plan,
			finishedAt: studySession.finishedAt
		})
		.from(studySession)
		.where(
			and(
				eq(studySession.userId, userId),
				ne(studySession.mode, 'practice'),
				sql`(${studySession.startedAt} at time zone ${timeZone})::date = ${day}::date`
			)
		)
		.orderBy(asc(studySession.startedAt))
		.limit(10);
	if (rows.length === 0) return null;
	const finished = rows.some((row) => row.finishedAt !== null);
	const first = rows.find((row) => row.finishedAt !== null) ?? rows[0]!;
	const tasks = (first.plan as { tasks?: unknown[] }).tasks;
	const planned = Array.isArray(tasks) ? tasks.length : 0;
	const [answered] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(attempt)
		.where(and(eq(attempt.studySessionId, first.id), ne(attempt.outcome, 'pending')));
	return { planned, answered: answered?.count ?? 0, finished };
}

/** The source keys of the quests completed on a day or in a week, which name what was completed. */
export async function listQuestKeys(
	db: Executor,
	userId: string,
	day: string,
	week: string
): Promise<string[]> {
	const result = await db.execute<{ source_key: string }>(sql`
		select source_key from xp_event
		where user_id = ${userId} and kind = 'quest'
			and (source_key like ${`quest:${day}:%`} or source_key = ${`quest:weekly:${week}`})
	`);
	return result.rows.map((row) => row.source_key);
}

/** How much of the game layer a person sees, and whether sounds are on. Full and silent when unknown. */
export async function getGameSetting(
	db: Executor,
	userId: string
): Promise<{ mode: GameMode; sound: boolean }> {
	const [row] = await db
		.select({ mode: user.gameMode, sound: user.soundEffects })
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	return row ?? { mode: 'full', sound: false };
}

/**
 * What the schedule says about each day of one person, derived from the log alone: a day with a
 * finished session was a day with something to do, and so were the days a check was due. The
 * live paths and the rebuild ask this one function, so that both count the same days.
 */
export async function dayFactsOf(
	db: Executor,
	userId: string,
	now: Date = new Date()
): Promise<DayFacts> {
	const [person] = await db
		.select({ timeZone: user.timeZone })
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	if (!person) throw new Error('user not found');
	const goalDays = await listGoalDays(db, userId, person.timeZone, '2000-01-01');
	const today = localDay(now, person.timeZone);
	const due = new Set(await listDueDays(db, userId, person.timeZone, goalDays[0] ?? today, today));
	for (const day of goalDays) due.add(day);
	return { due, introducible: new Set(goalDays) };
}

/** Counts a finished session in the game tables with the days of the log. Counting twice changes nothing. */
export async function countFinishedSession(db: Executor, sessionId: string): Promise<void> {
	const [found] = await db
		.select({ userId: studySession.userId })
		.from(studySession)
		.where(eq(studySession.id, sessionId));
	if (!found) return;
	await applyFinishedSession(db, sessionId, await dayFactsOf(db, found.userId));
}

/**
 * Rebuilds the game tables of one person from the log (the recompute job). The stored XP events
 * and the state are replaced; badges are only added to, and a badge for a skill that became
 * mastered needs the status changes, which the caller passes when it has them.
 */
export async function rebuildGameOf(
	db: Executor,
	userId: string,
	options: Pick<GameOptions, 'statusChanges'> = {},
	now: Date = new Date()
) {
	return rebuildGame(db, userId, { ...options, facts: await dayFactsOf(db, userId, now) });
}
