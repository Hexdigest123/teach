import { error } from '@sveltejs/kit';
import {
	daysBetween,
	localDay,
	recomputeCourse,
	type GameStatusChange,
	type LearnerStatus,
	type PolicyParams,
	type XpKind
} from '@teach/core';
import {
	applyAttemptXp,
	applyFinishedSession,
	findStudySession,
	findUserById,
	getGameSetting,
	getGameState,
	getPolicy,
	isFirstFinishedOfDay,
	listBadges,
	listDueDays,
	listPathPasses,
	listGoalDays,
	listSessionAttempts,
	listSkills,
	listSkillStates,
	listXpEvents,
	loadCourseSnapshot,
	loadSkillLog,
	rebuildSkillStates,
	refreshBadges,
	type Attempt,
	type Db,
	type StudySession
} from '@teach/db';
import type {
	MovedSkill,
	ReturnDay,
	SessionSummary,
	SummaryBadge,
	SummaryGame,
	SummaryLesson,
	SummaryQuest,
	XpPart
} from '#lib/summary/types.ts';
import { rulesOfPolicy } from '../game/view.ts';
import { memberMayDo } from '../courses/access.ts';
import { loadPath, nodeByKey } from '../path/load.ts';
import { testOutFailed } from '../study/lesson-rules.ts';
import { parsePlan, type StudyPlan } from '../study/plan.ts';

type User = { id: string } | null;

/** How many days of returns the summary lists. */
const RETURN_DAYS = 3;

const statusOrder: Record<LearnerStatus, number> = {
	mastered: 0,
	consolidating: 1,
	provisional: 2,
	learning: 3,
	unseen: 4
};

/**
 * Counts the session in the game tables, the way the app counts a session that ended: the XP of
 * its attempts, its goal day and the streak, the quests of the day, the badges. Everything it
 * writes is keyed, so a second call, a reload of the summary, or a rebuild from the log leaves
 * the same rows. The game layer is read-only toward the rest of the system.
 */
async function countSession(
	db: Db,
	session: { id: string; userId: string; courseId: string; finishedAt: Date },
	attemptIds: string[],
	timeZone: string,
	statusChanges: GameStatusChange[]
): Promise<void> {
	for (const id of attemptIds) await applyAttemptXp(db, id);
	const day = localDay(session.finishedAt, timeZone);
	const goalDays = await listGoalDays(db, session.userId, timeZone, '2000-01-01');
	const due = new Set(await listDueDays(db, session.userId, timeZone, goalDays[0] ?? day, day));
	// The session is itself a day with something due, and a day on which a skill could start.
	due.add(day);
	const facts = { due, introducible: new Set([day]) };
	await applyFinishedSession(db, session.id, facts);
	await refreshBadges(db, session.userId, { facts, statusChanges });
}

/** Skills that this session moved from one status to another, from the log before and after it. */
async function movedSkills(
	db: Db,
	session: { userId: string; courseId: string },
	attemptIds: ReadonlySet<string>,
	course: { examDate: string | null; policyVersion: number }
): Promise<{ moved: MovedSkill[]; mastered: GameStatusChange[] }> {
	// The course's policy, as the status fold of the course reads it; never the newest one.
	const policy = await getPolicy(db, course.policyVersion);
	if (!policy) throw new Error(`policy version ${course.policyVersion} is not stored`);
	const examDate = course.examDate;
	const params = policy.params as unknown as PolicyParams;
	const snapshot = await loadCourseSnapshot(db, session.courseId, { examDate });
	const log = await loadSkillLog(db, { userId: session.userId, courseId: session.courseId });
	const mine = log.filter((entry) => attemptIds.has(entry.id));
	if (mine.length === 0) return { moved: [], mastered: [] };
	const end = Math.max(...mine.map((entry) => entry.submittedAt.getTime()));
	const upToEnd = log.filter((entry) => entry.submittedAt.getTime() <= end);
	const before = recomputeCourse(
		upToEnd.filter((entry) => !attemptIds.has(entry.id)),
		snapshot,
		params
	).states;
	const after = recomputeCourse(upToEnd, snapshot, params).states;
	const names = new Map((await listSkills(db, session.courseId)).map((s) => [s.id, s.name]));
	const touched = new Set(mine.map((entry) => entry.skillId));
	const moved: MovedSkill[] = [];
	const mastered: GameStatusChange[] = [];
	for (const skillId of touched) {
		const from = before.get(skillId)?.status ?? 'unseen';
		const to = after.get(skillId)?.status ?? 'unseen';
		if (from === to) continue;
		moved.push({ skillId, name: names.get(skillId) ?? '', from, to });
		if (to === 'mastered') {
			mastered.push({
				courseId: session.courseId,
				skillId,
				status: 'mastered',
				at: new Date(end)
			});
		}
	}
	moved.sort((a, b) => statusOrder[a.to] - statusOrder[b.to] || a.name.localeCompare(b.name, 'en'));
	return { moved, mastered };
}

/** When the skills of the course come back: the next days with something due, with their counts. */
async function returnsOf(
	db: Db,
	userId: string,
	courseId: string,
	timeZone: string,
	now: Date
): Promise<{ returns: ReturnDay[]; dueNow: number }> {
	const today = localDay(now, timeZone);
	const counts = new Map<string, number>();
	let dueNow = 0;
	for (const state of await listSkillStates(db, userId, courseId)) {
		if (state.dueAt === null || state.status === 'unseen' || state.status === 'learning') continue;
		if (state.dueAt.getTime() <= now.getTime()) dueNow += 1;
		const day = localDay(state.dueAt, timeZone);
		const key = day < today ? today : day;
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	const returns = [...counts.entries()]
		.sort(([a], [b]) => (a < b ? -1 : 1))
		.slice(0, RETURN_DAYS)
		.map(([date, count]) => ({ date, days: daysBetween(today, date), count }));
	return { returns, dueNow };
}

/** The part of the quest key after the day: `quest:2026-01-05:finish_session` is `finish_session`. */
function questId(sourceKey: string): string {
	if (sourceKey.startsWith('quest:weekly:')) return 'weekly';
	const parts = sourceKey.split(':');
	return parts[parts.length - 1] ?? sourceKey;
}

async function gameOf(
	db: Db,
	session: { id: string; userId: string; startedAt: Date; finishedAt: Date },
	attemptIds: ReadonlySet<string>,
	timeZone: string,
	policyVersion: number
): Promise<SummaryGame> {
	// The session belongs to one course: its game rules are that course's policy.
	const rules = await rulesOfPolicy(db, policyVersion);
	const events = (await listXpEvents(db, session.userId, 5000)).filter(
		(event) =>
			(event.attemptId !== null && attemptIds.has(event.attemptId)) ||
			event.sourceKey.includes(session.id) ||
			(event.kind === 'quest' && event.createdAt.getTime() >= session.startedAt.getTime())
	);
	const byKind = new Map<XpKind, XpPart>();
	for (const event of events) {
		const part = byKind.get(event.kind) ?? { kind: event.kind, xp: 0, count: 0 };
		part.xp += event.xp;
		part.count += 1;
		byKind.set(event.kind, part);
	}
	const parts = [...byKind.values()];
	const quests: SummaryQuest[] = events
		.filter((event) => event.kind === 'quest')
		.map((event) => {
			const id = questId(event.sourceKey);
			return id === 'weekly'
				? { id, xp: event.xp, target: rules.weekly_goal_days }
				: { id, xp: event.xp };
		});
	const state = await getGameState(db, session.userId);
	const first = await isFirstFinishedOfDay(db, session.id, timeZone);
	const days = state?.streakDays ?? 0;
	const badges: SummaryBadge[] = (await listBadges(db, session.userId))
		.filter((row) => row.awardedAt.getTime() >= session.startedAt.getTime())
		.map((row) => ({ kind: row.badge, tier: row.tier }));
	return {
		xp: {
			earned: parts.reduce((sum, part) => sum + part.xp, 0),
			total: state?.xpTotal ?? 0,
			parts
		},
		goal: { fresh: first },
		streak: {
			days,
			ticked: first,
			milestone: first && rules.steady_tiers.includes(days) ? days : null
		},
		quests,
		badges
	};
}

/**
 * The lesson of the lesson path a finished session closed: a lesson whose pass is recorded (or a
 * replay of one), or a test-out, passed or failed. Null for any other session, and for a round
 * that was not the last of its lesson.
 */
async function lessonOf(
	db: Db,
	session: StudySession,
	plan: StudyPlan,
	attempts: readonly Attempt[]
): Promise<SummaryLesson | null> {
	if (!plan.lesson && !plan.testOut) return null;
	const path = await loadPath(db, session.userId, session.courseId);
	if (plan.testOut) {
		const unitId = plan.testOut.unitId;
		return {
			nodeLabel: path.units.find((unit) => unit.id === unitId)?.title ?? '',
			kind: 'test-out',
			outcome: testOutFailed(plan.testOut, attempts) ? 'test-out-failed' : 'test-out-passed'
		};
	}
	const lesson = plan.lesson!;
	const nodeLabel = nodeByKey(path, lesson.nodeKey)?.label ?? '';
	if (lesson.replay) return { nodeLabel, kind: lesson.kind, outcome: 'replayed' };
	const passes = await listPathPasses(db, session.userId, session.courseId);
	return passes.some((pass) => pass.nodeKey === lesson.nodeKey)
		? { nodeLabel, kind: lesson.kind, outcome: 'passed' }
		: null;
}

/**
 * The data of the session summary. A session that is not finished has none yet: the page sends
 * the person back to the session. Any other person's session and any other course are the same
 * 404, so that the answer tells nothing about them.
 */
export async function loadSessionSummary(
	db: Db,
	user: User,
	courseId: string,
	sessionId: string | null,
	now: Date = new Date()
): Promise<SessionSummary> {
	if (user === null) error(401, 'Sign in to continue');
	const { membership } = await memberMayDo(db, user, courseId, 'study');
	if (sessionId === null || !/^[0-9a-f-]{36}$/i.test(sessionId)) error(404, 'Not found');
	const session = await findStudySession(db, sessionId);
	if (!session || session.userId !== user.id || session.courseId !== membership.course.id) {
		error(404, 'Not found');
	}
	if (session.finishedAt === null) {
		return { state: 'open', courseId: membership.course.id, sessionId: session.id };
	}
	const finishedAt = session.finishedAt;

	const person = await findUserById(db, user.id);
	const timeZone = person?.timeZone ?? 'UTC';
	const setting = await getGameSetting(db, user.id);
	const attempts = await listSessionAttempts(db, session.id);
	const attemptIds = new Set(attempts.map((attempt) => attempt.id));

	const { moved, mastered } = await movedSkills(db, session, attemptIds, {
		examDate: membership.examDate,
		policyVersion: membership.course.policyVersion
	});
	await countSession(
		db,
		{ id: session.id, userId: user.id, courseId: session.courseId, finishedAt },
		attempts.filter((attempt) => attempt.outcome !== 'pending').map((attempt) => attempt.id),
		timeZone,
		mastered
	);
	// The skill states are a cache of the log. The check path resolves verdicts without writing
	// them, so the summary brings them up to date, which is safe to repeat: a rebuild from the log
	// is what the incremental update is tested to equal.
	await rebuildSkillStates(db, {
		userId: user.id,
		courseId: session.courseId,
		settings: { examDate: membership.examDate }
	});
	const { returns, dueNow } = await returnsOf(db, user.id, session.courseId, timeZone, now);

	const measured = attempts.reduce((sum, attempt) => sum + (attempt.durationMs ?? 0), 0);
	const wall = finishedAt.getTime() - session.startedAt.getTime();
	const minutes = Math.max(1, Math.round((measured > 0 ? measured : wall) / 60_000));
	const plan = parsePlan(session.plan);

	return {
		state: 'done',
		course: { id: membership.course.id, title: membership.course.title },
		sessionId: session.id,
		mode: setting.mode,
		sound: setting.sound,
		minutes,
		taskCount: attempts.length,
		moved,
		returns,
		keepGoing: dueNow > 0,
		lesson: await lessonOf(db, session, plan, attempts),
		returnTo: plan.hub ? 'practice' : plan.lesson || plan.testOut ? 'course' : 'home',
		game:
			setting.mode === 'off'
				? null
				: await gameOf(
						db,
						{ id: session.id, userId: user.id, startedAt: session.startedAt, finishedAt },
						attemptIds,
						timeZone,
						membership.course.policyVersion
					)
	};
}
