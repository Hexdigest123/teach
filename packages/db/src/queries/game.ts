import {
	addEventsToState,
	applyGoalDay,
	attemptEvents,
	completedQuests,
	deriveGame,
	emptyGameState,
	gameRules,
	localDay,
	milestoneEvent,
	reachableQuests,
	selectDailyQuests,
	weekStart,
	type AttemptContext,
	type AttemptOutcome,
	type DayFacts,
	type GameAttempt,
	type GameLog,
	type GameMilestone,
	type GameMode,
	type GameResult,
	type GameRules,
	type GameStateRow,
	type GameStatusChange,
	type PolicyParams,
	type SkillLast,
	type XpEvent
} from '@teach/core';
import { and, asc, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import {
	attempt,
	badgeAward,
	course,
	courseMember,
	gameState,
	itemSkill,
	pathPass,
	studySession,
	user,
	xpEvent
} from '../schema';
import { getPolicy } from './policy';

/*
 * The game layer is read-only toward the rest of the system: nothing here writes to attempts,
 * sessions, skill state, the schedule or a verdict. Everything it stores can be rebuilt from the
 * log with `rebuildGame`, and the incremental functions below produce the same rows.
 */

export type XpEventRow = typeof xpEvent.$inferSelect;
export type GameStateRecord = typeof gameState.$inferSelect;
export type BadgeAwardRow = typeof badgeAward.$inferSelect;

const lock = (db: Executor, userId: string) =>
	db.execute(sql`select pg_advisory_xact_lock(hashtext(${`game:${userId}`}))`);

async function personOf(db: Executor, userId: string) {
	const [row] = await db
		.select({ timeZone: user.timeZone, gameMode: user.gameMode, soundEffects: user.soundEffects })
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	if (!row) throw new Error('user not found');
	return row;
}

/**
 * The policy version whose game rules a person's game stands under. The game runs across courses,
 * so no single course decides: it is the version of the stored game state, which a rebuild sets to
 * the newest version among the person's attempts, sessions and milestones (the version their XP,
 * streak and badges were last derived under). Without a game state, the newest version among the
 * courses the person is a member of, which their first event will carry; null when they have neither.
 */
export async function gamePolicyVersion(db: Executor, userId: string): Promise<number | null> {
	const state = await getGameState(db, userId);
	if (state) return state.policyVersion;
	const [row] = await db
		.select({ version: sql<number | null>`max(${course.policyVersion})` })
		.from(courseMember)
		.innerJoin(course, eq(course.id, courseMember.courseId))
		.where(and(eq(courseMember.userId, userId), isNull(course.deletedAt)));
	return row?.version ?? null;
}

/** The game rules of each policy version in use, read from the policy table. */
export async function loadRulesFor(
	db: Executor,
	versions: Iterable<number>
): Promise<(version: number) => GameRules> {
	const rules = new Map<number, GameRules>();
	for (const version of new Set(versions)) {
		const row = await getPolicy(db, version);
		if (!row) throw new Error(`policy ${version} not found`);
		rules.set(version, gameRules(row.params as unknown as PolicyParams));
	}
	return (version) => {
		const found = rules.get(version);
		if (!found) throw new Error(`policy ${version} was not loaded`);
		return found;
	};
}

const primarySkill = and(eq(itemSkill.itemId, attempt.itemId), eq(itemSkill.role, 'primary'));

async function sessionMilestones(
	db: Executor,
	sessions: {
		id: string;
		courseId: string;
		mode: string;
		finishedAt: Date;
		policyVersion: number;
	}[]
): Promise<GameMilestone[]> {
	const milestones: GameMilestone[] = [];
	for (const s of sessions) {
		const base = { courseId: s.courseId, at: s.finishedAt, policyVersion: s.policyVersion };
		if (s.mode === 'diagnose') milestones.push({ ...base, kind: 'diagnosis', key: s.courseId });
		if (s.mode === 'mock') milestones.push({ ...base, kind: 'mock', key: s.id });
		if (s.mode === 'introduce') {
			const skills = await db
				.selectDistinct({ skillId: itemSkill.skillId })
				.from(attempt)
				.innerJoin(itemSkill, primarySkill)
				.where(eq(attempt.studySessionId, s.id));
			for (const skill of skills) {
				milestones.push({ ...base, kind: 'introduction', key: skill.skillId });
			}
		}
	}
	return milestones;
}

async function finishedSessions(db: Executor, userId: string) {
	return db
		.select({
			id: studySession.id,
			courseId: studySession.courseId,
			mode: studySession.mode,
			finishedAt: studySession.finishedAt,
			policyVersion: course.policyVersion
		})
		.from(studySession)
		.innerJoin(course, eq(course.id, studySession.courseId))
		.where(and(eq(studySession.userId, userId), isNotNull(studySession.finishedAt)))
		.then((rows) => rows.map((row) => ({ ...row, finishedAt: row.finishedAt! })));
}

/** The chests a person opened on the lesson path: each a milestone keyed by its node. */
async function chestMilestones(
	db: Executor,
	userId: string,
	only?: { courseId: string; nodeKey: string }
): Promise<GameMilestone[]> {
	const rows = await db
		.select({
			courseId: pathPass.courseId,
			nodeKey: pathPass.nodeKey,
			passedAt: pathPass.passedAt,
			policyVersion: course.policyVersion
		})
		.from(pathPass)
		.innerJoin(course, eq(course.id, pathPass.courseId))
		.where(
			and(
				eq(pathPass.userId, userId),
				eq(pathPass.kind, 'chest'),
				...(only ? [eq(pathPass.courseId, only.courseId), eq(pathPass.nodeKey, only.nodeKey)] : [])
			)
		);
	return rows.map((row) => ({
		kind: 'chest',
		courseId: row.courseId,
		key: row.nodeKey,
		at: row.passedAt,
		policyVersion: row.policyVersion
	}));
}

/** What the game layer reads of one person's log: resolved attempts and finished sessions. */
export async function loadGameLog(
	db: Executor,
	userId: string,
	statusChanges: GameStatusChange[] = []
): Promise<GameLog> {
	const rows = await db
		.select({
			id: attempt.id,
			courseId: attempt.courseId,
			skillId: itemSkill.skillId,
			itemId: attempt.itemId,
			mode: attempt.mode,
			outcome: attempt.outcome,
			confidence: attempt.confidence,
			skipped: sql<boolean>`coalesce((${attempt.answer} ->> 'skipped')::boolean, false)`,
			submittedAt: attempt.submittedAt,
			policyVersion: attempt.policyVersion
		})
		.from(attempt)
		.leftJoin(itemSkill, primarySkill)
		.where(and(eq(attempt.userId, userId), sql`${attempt.outcome} <> 'pending'`))
		.orderBy(asc(attempt.submittedAt), asc(attempt.id));
	const sessions = await finishedSessions(db, userId);
	return {
		attempts: rows,
		sessions: sessions.map((s) => ({
			id: s.id,
			courseId: s.courseId,
			finishedAt: s.finishedAt,
			policyVersion: s.policyVersion
		})),
		milestones: [
			...(await sessionMilestones(db, sessions)),
			...(await chestMilestones(db, userId))
		],
		statusChanges
	};
}

export interface GameOptions {
	/** What the schedule says about each day; derived by the caller from the log. */
	facts: DayFacts;
	/** Skills that became mastered or lapsed, from the status derivation. */
	statusChanges?: GameStatusChange[];
}

function stateRow(state: GameStateRow) {
	return {
		xpTotal: state.xpTotal,
		xpWeek: state.xpWeek,
		weekStart: state.weekStart,
		streakDays: state.streakDays,
		streakBest: state.streakBest,
		freezesHeld: state.freezesHeld,
		lastGoalDay: state.lastGoalDay,
		policyVersion: state.policyVersion
	};
}

const toEventRow = (userId: string, event: XpEvent): typeof xpEvent.$inferInsert => ({
	userId,
	courseId: event.courseId,
	attemptId: event.attemptId,
	kind: event.kind,
	xp: event.xp,
	localDay: event.localDay,
	sourceKey: event.sourceKey,
	policyVersion: event.policyVersion
});

/** Inserts the badges that are missing. A badge that exists is kept as it is, and none is removed. */
async function insertBadges(db: Executor, userId: string, badges: GameResult['badges']) {
	if (badges.length === 0) return;
	await db
		.insert(badgeAward)
		.values(
			badges.map((b) => ({
				userId,
				badge: b.badge,
				tier: b.tier,
				courseId: b.courseId,
				awardedAt: b.awardedAt,
				evidence: { ...b.evidence }
			}))
		)
		.onConflictDoNothing();
}

/**
 * The full rebuild: derives XP, streak, quests and badges from the log and writes them. The XP
 * events and the state are replaced; badges are only added to. Run it with every game table
 * empty or filled and the result is the same.
 */
export async function rebuildGame(
	db: Executor,
	userId: string,
	options: GameOptions
): Promise<GameResult> {
	return db.transaction(async (tx) => {
		await lock(tx, userId);
		const person = await personOf(tx, userId);
		const log = await loadGameLog(tx, userId, options.statusChanges);
		const versions = new Set<number>([
			...log.attempts.map((a) => a.policyVersion),
			...log.sessions.map((s) => s.policyVersion),
			...log.milestones.map((m) => m.policyVersion)
		]);
		if (versions.size === 0) versions.add(1);
		const policyVersion = Math.max(...versions);
		const rulesFor = await loadRulesFor(tx, versions);
		const result = deriveGame({
			userId,
			timeZone: person.timeZone,
			log,
			facts: options.facts,
			rulesFor,
			policyVersion
		});
		await tx.delete(xpEvent).where(eq(xpEvent.userId, userId));
		if (result.events.length > 0) {
			await tx.insert(xpEvent).values(result.events.map((e) => toEventRow(userId, e)));
		}
		await tx
			.insert(gameState)
			.values({ userId, ...stateRow(result.state) })
			.onConflictDoUpdate({ target: gameState.userId, set: stateRow(result.state) });
		await insertBadges(tx, userId, result.badges);
		return result;
	});
}

async function currentState(tx: Executor, userId: string, policyVersion: number) {
	await tx
		.insert(gameState)
		.values({ userId, ...stateRow(emptyGameState(policyVersion)) })
		.onConflictDoNothing();
	const [row] = await tx.select().from(gameState).where(eq(gameState.userId, userId)).for('update');
	return row!;
}

const toState = (row: GameStateRecord): GameStateRow => ({
	xpTotal: row.xpTotal,
	xpWeek: row.xpWeek,
	weekStart: row.weekStart,
	streakDays: row.streakDays,
	streakBest: row.streakBest,
	freezesHeld: row.freezesHeld,
	lastGoalDay: row.lastGoalDay,
	policyVersion: row.policyVersion
});

/** Writes events that are not stored yet and adds exactly those to the XP of the state. */
async function addEvents(tx: Executor, userId: string, events: XpEvent[], policyVersion: number) {
	const state = await currentState(tx, userId, policyVersion);
	if (events.length === 0) return state;
	const inserted = await tx
		.insert(xpEvent)
		.values(events.map((e) => toEventRow(userId, e)))
		.onConflictDoNothing()
		.returning({ kind: xpEvent.kind, sourceKey: xpEvent.sourceKey });
	const fresh = new Set(inserted.map((row) => `${row.kind}|${row.sourceKey}`));
	const added = events.filter((e) => fresh.has(`${e.kind}|${e.sourceKey}`));
	if (added.length === 0) return state;
	const next = addEventsToState(toState(state), added);
	await tx
		.update(gameState)
		.set({
			xpTotal: next.xpTotal,
			xpWeek: next.xpWeek,
			weekStart: next.weekStart,
			policyVersion: Math.max(state.policyVersion, policyVersion)
		})
		.where(eq(gameState.userId, userId));
	return { ...state, ...next };
}

const skillKeySql = sql`coalesce(s.skill_id::text, 'item:' || a.item_id::text)`;

/**
 * What came before an attempt, read from the attempts before it of the same person. This is the
 * context the rules need; the rebuild folds the same facts over the whole log.
 */
async function contextOfAttempt(
	db: Executor,
	attemptId: string,
	timeZone: string
): Promise<AttemptContext> {
	const result = await db.execute<{
		previous_at: Date | null;
		previous_outcome: AttemptOutcome | null;
		item_seen: boolean;
		check_item_seen: boolean;
		skill_day_checks: number;
		day_practice: number;
	}>(sql`
		with me as (
			select a.id, a.user_id, a.item_id, a.submitted_at,
				${skillKeySql} as skill_key,
				(a.submitted_at at time zone ${timeZone})::date as day
			from attempt a
			left join item_skill s on s.item_id = a.item_id and s.role = 'primary'
			where a.id = ${attemptId}
		),
		prior as (
			select a.id, a.item_id, a.mode, a.submitted_at, a.outcome,
				coalesce((a.answer ->> 'skipped')::boolean, false) as skipped,
				${skillKeySql} as skill_key,
				(a.submitted_at at time zone ${timeZone})::date as day
			from attempt a
			left join item_skill s on s.item_id = a.item_id and s.role = 'primary', me
			where a.user_id = me.user_id and a.outcome <> 'pending'
				and (a.submitted_at, a.id) < (me.submitted_at, me.id)
		)
		select
			(select p.submitted_at from prior p, me where p.skill_key = me.skill_key
				order by p.submitted_at desc, p.id desc limit 1) as previous_at,
			(select p.outcome from prior p, me where p.skill_key = me.skill_key
				order by p.submitted_at desc, p.id desc limit 1) as previous_outcome,
			exists (select 1 from prior p, me where p.item_id = me.item_id) as item_seen,
			exists (select 1 from prior p, me where p.item_id = me.item_id and p.mode = 'check') as check_item_seen,
			(select count(*)::int from prior p, me
				where p.mode = 'check' and not p.skipped and p.skill_key = me.skill_key and p.day = me.day
					and not exists (select 1 from prior q where q.mode = 'check' and q.item_id = p.item_id
						and (q.submitted_at, q.id) < (p.submitted_at, p.id))) as skill_day_checks,
			(select count(*)::int from prior p, me
				where p.mode = 'practice' and not p.skipped and p.day = me.day) as day_practice
	`);
	const row = result.rows[0]!;
	return {
		previous:
			row.previous_at && row.previous_outcome
				? { at: new Date(row.previous_at), outcome: row.previous_outcome }
				: null,
		itemSeen: row.item_seen,
		checkItemSeen: row.check_item_seen,
		skillDayChecks: row.skill_day_checks,
		dayPractice: row.day_practice
	};
}

async function loadAttempt(db: Executor, attemptId: string): Promise<GameAttempt | undefined> {
	const [row] = await db
		.select({
			id: attempt.id,
			courseId: attempt.courseId,
			skillId: itemSkill.skillId,
			itemId: attempt.itemId,
			mode: attempt.mode,
			outcome: attempt.outcome,
			confidence: attempt.confidence,
			skipped: sql<boolean>`coalesce((${attempt.answer} ->> 'skipped')::boolean, false)`,
			submittedAt: attempt.submittedAt,
			policyVersion: attempt.policyVersion
		})
		.from(attempt)
		.leftJoin(itemSkill, primarySkill)
		.where(eq(attempt.id, attemptId))
		.limit(1);
	return row;
}

/**
 * Counts one resolved attempt. A pending attempt earns nothing yet; counting the same attempt
 * again changes nothing. Returns the XP events that were new.
 */
export async function applyAttemptXp(db: Executor, attemptId: string): Promise<XpEvent[]> {
	return db.transaction(async (tx) => {
		const found = await loadAttempt(tx, attemptId);
		if (!found || found.outcome === 'pending') return [];
		const [owner] = await tx
			.select({ userId: attempt.userId })
			.from(attempt)
			.where(eq(attempt.id, attemptId));
		const userId = owner!.userId;
		await lock(tx, userId);
		const person = await personOf(tx, userId);
		const context = await contextOfAttempt(tx, attemptId, person.timeZone);
		const rulesFor = await loadRulesFor(tx, [found.policyVersion]);
		const events = attemptEvents(found, context, rulesFor(found.policyVersion), person.timeZone);
		await addEvents(tx, userId, events, found.policyVersion);
		return events;
	});
}

/**
 * Counts one resolved attempt and settles the quests of its day. This is the call made in the
 * transaction that resolves an outcome.
 */
export async function recordResolvedAttempt(
	db: Executor,
	attemptId: string,
	facts: DayFacts
): Promise<XpEvent[]> {
	const events = await applyAttemptXp(db, attemptId);
	const [row] = await db
		.select({ userId: attempt.userId, submittedAt: attempt.submittedAt, outcome: attempt.outcome })
		.from(attempt)
		.where(eq(attempt.id, attemptId));
	if (row && row.outcome !== 'pending') {
		const person = await personOf(db, row.userId);
		await settleQuests(db, row.userId, localDay(row.submittedAt, person.timeZone), facts);
	}
	return events;
}

/**
 * Settles the quests of one day from what happened on it: the daily quests that were reachable
 * and chosen, and the weekly one. Completed quests stay completed.
 */
export async function settleQuests(
	db: Executor,
	userId: string,
	day: string,
	facts: DayFacts
): Promise<XpEvent[]> {
	return db.transaction(async (tx) => {
		await lock(tx, userId);
		const person = await personOf(tx, userId);
		const state = await currentState(tx, userId, 1);
		const rulesFor = await loadRulesFor(tx, [state.policyVersion]);
		const rules = rulesFor(state.policyVersion);
		const tz = person.timeZone;

		const dayRows = await tx
			.select({ id: attempt.id })
			.from(attempt)
			.where(
				and(
					eq(attempt.userId, userId),
					eq(attempt.mode, 'check'),
					sql`${attempt.outcome} <> 'pending'`,
					sql`(${attempt.submittedAt} at time zone ${tz})::date = ${day}::date`
				)
			)
			.orderBy(asc(attempt.submittedAt), asc(attempt.id));
		const checks = [];
		for (const row of dayRows) {
			const found = (await loadAttempt(tx, row.id))!;
			checks.push({ attempt: found, context: await contextOfAttempt(tx, row.id, tz) });
		}
		const sessions = await finishedSessions(tx, userId);
		const goalDay = sessions.some((s) => localDay(s.finishedAt, tz) === day);
		const [intro] = await tx
			.select({ count: sql<number>`count(*)::int` })
			.from(xpEvent)
			.where(
				and(
					eq(xpEvent.userId, userId),
					eq(xpEvent.kind, 'introduction'),
					sql`${xpEvent.localDay} = ${day}::date`
				)
			);
		const last = await tx.execute<{ outcome: AttemptOutcome; day: string }>(sql`
			select distinct on (${skillKeySql}) a.outcome, to_char((a.submitted_at at time zone ${tz})::date, 'YYYY-MM-DD') as day
			from attempt a left join item_skill s on s.item_id = a.item_id and s.role = 'primary'
			where a.user_id = ${userId} and a.outcome <> 'pending'
				and (a.submitted_at at time zone ${tz})::date < ${day}::date
			order by ${skillKeySql}, a.submitted_at desc, a.id desc
		`);
		const skillLast: SkillLast[] = last.rows.map((r) => ({ day: r.day, outcome: r.outcome }));
		const chosen = selectDailyQuests(
			userId,
			day,
			reachableQuests(day, skillLast, facts, rules),
			rules
		);
		const completed = completedQuests(
			chosen,
			{ checks, goalDay, introductions: intro?.count ?? 0 },
			rules
		);
		const events: XpEvent[] = completed.map((id) => ({
			kind: 'quest',
			xp: rules.quest_xp,
			courseId: null,
			attemptId: null,
			localDay: day,
			sourceKey: `quest:${day}:${id}`,
			policyVersion: state.policyVersion
		}));

		const week = weekStart(day);
		const goalDays = [...new Set(sessions.map((s) => localDay(s.finishedAt, tz)))]
			.filter((d) => weekStart(d) === week)
			.sort();
		const reached = goalDays[rules.weekly_goal_days - 1];
		if (reached !== undefined) {
			events.push({
				kind: 'quest',
				xp: rules.weekly_quest_xp,
				courseId: null,
				attemptId: null,
				localDay: reached,
				sourceKey: `quest:weekly:${week}`,
				policyVersion: state.policyVersion
			});
		}
		await addEvents(tx, userId, events, state.policyVersion);
		return events;
	});
}

/**
 * Counts a finished session: its milestones (introduction, diagnosis, mock sitting), its goal
 * day for the streak, and the quests of that day. Counting a session twice changes nothing.
 */
export async function applyFinishedSession(
	db: Executor,
	sessionId: string,
	facts: DayFacts
): Promise<void> {
	await db.transaction(async (tx) => {
		const [found] = await tx
			.select({ userId: studySession.userId })
			.from(studySession)
			.where(eq(studySession.id, sessionId));
		if (!found) return;
		const userId = found.userId;
		await lock(tx, userId);
		const person = await personOf(tx, userId);
		const rows = (await finishedSessions(tx, userId)).filter((s) => s.id === sessionId);
		const session = rows[0];
		if (!session) return;
		const rulesFor = await loadRulesFor(tx, [session.policyVersion]);
		const rules = rulesFor(session.policyVersion);
		const milestones = await sessionMilestones(tx, rows);
		const events = milestones
			.map((m) => milestoneEvent(m, rules, person.timeZone))
			.filter((e): e is XpEvent => e !== null);
		const state = await addEvents(tx, userId, events, session.policyVersion);
		const day = localDay(session.finishedAt, person.timeZone);
		const step = applyGoalDay(
			{
				streak: state.streakDays,
				best: state.streakBest,
				freezes: state.freezesHeld,
				lastGoalDay: state.lastGoalDay
			},
			day,
			facts.due,
			rules
		);
		await tx
			.update(gameState)
			.set({
				streakDays: step.state.streak,
				streakBest: step.state.best,
				freezesHeld: step.state.freezes,
				lastGoalDay: step.state.lastGoalDay
			})
			.where(eq(gameState.userId, userId));
	});
	const [found] = await db
		.select({ userId: studySession.userId, finishedAt: studySession.finishedAt })
		.from(studySession)
		.where(eq(studySession.id, sessionId));
	if (found?.finishedAt) {
		const person = await personOf(db, found.userId);
		await settleQuests(db, found.userId, localDay(found.finishedAt, person.timeZone), facts);
	}
}

/**
 * Counts a chest the person opened on the lesson path (its pass, kind `chest`, is recorded
 * first): the bonus XP of the chest, once. Opening it again, or a rebuild, changes nothing.
 * Returns the XP it earned now, 0 when it had been counted or there is no such pass.
 */
export async function applyChestXp(
	db: Executor,
	userId: string,
	courseId: string,
	nodeKey: string
): Promise<number> {
	return db.transaction(async (tx) => {
		await lock(tx, userId);
		const [milestone] = await chestMilestones(tx, userId, { courseId, nodeKey });
		if (!milestone) return 0;
		const person = await personOf(tx, userId);
		const rulesFor = await loadRulesFor(tx, [milestone.policyVersion]);
		const event = milestoneEvent(milestone, rulesFor(milestone.policyVersion), person.timeZone);
		if (!event) return 0;
		const before = await currentState(tx, userId, milestone.policyVersion);
		const after = await addEvents(tx, userId, [event], milestone.policyVersion);
		return after.xpTotal - before.xpTotal;
	});
}

/**
 * Awards the badges the log has earned so far. It reads the whole log, since a badge such as
 * "Well calibrated" looks at the last 30 checks; it only adds, never removes.
 */
export async function refreshBadges(
	db: Executor,
	userId: string,
	options: GameOptions
): Promise<BadgeAwardRow[]> {
	return db.transaction(async (tx) => {
		await lock(tx, userId);
		const person = await personOf(tx, userId);
		const log = await loadGameLog(tx, userId, options.statusChanges);
		const versions = new Set<number>([
			...log.attempts.map((a) => a.policyVersion),
			...log.sessions.map((s) => s.policyVersion),
			...log.milestones.map((m) => m.policyVersion),
			1
		]);
		const policyVersion = Math.max(...versions);
		const result = deriveGame({
			userId,
			timeZone: person.timeZone,
			log,
			facts: options.facts,
			rulesFor: await loadRulesFor(tx, versions),
			policyVersion
		});
		await insertBadges(tx, userId, result.badges);
		return listBadges(tx, userId);
	});
}

export async function getGameState(
	db: Executor,
	userId: string
): Promise<GameStateRecord | undefined> {
	const [row] = await db.select().from(gameState).where(eq(gameState.userId, userId));
	return row;
}

export async function listXpEvents(
	db: Executor,
	userId: string,
	limit = 500
): Promise<XpEventRow[]> {
	return db
		.select()
		.from(xpEvent)
		.where(eq(xpEvent.userId, userId))
		.orderBy(desc(xpEvent.localDay), desc(xpEvent.createdAt))
		.limit(limit);
}

export async function listBadges(db: Executor, userId: string): Promise<BadgeAwardRow[]> {
	return db
		.select()
		.from(badgeAward)
		.where(eq(badgeAward.userId, userId))
		.orderBy(asc(badgeAward.awardedAt), asc(badgeAward.badge), asc(badgeAward.tier));
}

/** Sets how much of the game layer a person sees. `off` hides it and changes nothing else. */
export async function setGameMode(db: Executor, userId: string, mode: GameMode): Promise<void> {
	await db.update(user).set({ gameMode: mode }).where(eq(user.id, userId));
}

export async function setSoundEffects(db: Executor, userId: string, on: boolean): Promise<void> {
	await db.update(user).set({ soundEffects: on }).where(eq(user.id, userId));
}
