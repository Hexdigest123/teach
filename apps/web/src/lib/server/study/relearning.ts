import type { PolicyParams } from '@teach/core';
import {
	appendPlanItem,
	findServerItem,
	findStudySession,
	getPolicy,
	listSessionAttempts,
	type Attempt,
	type Course,
	type Db,
	type StudySession
} from '@teach/db';
import { nextPracticeItem } from './practice.ts';
import {
	parsePlan,
	relearningDone,
	relearningSegments,
	type Segment,
	type StudyPlan
} from './plan.ts';

/** The policy the course is under. Never a silent default: a course without its policy is an error. */
export async function coursePolicy(
	db: Db,
	course: Pick<Course, 'policyVersion'>
): Promise<PolicyParams> {
	const policy = await getPolicy(db, course.policyVersion);
	if (!policy) throw new Error(`policy version ${course.policyVersion} is missing`);
	return policy.params as unknown as PolicyParams;
}

/**
 * Relearning is part of a composed day: after the checks of its check segment. Exam mode and
 * the check over every task are tests the learner chose, and end as they are.
 */
export const relearnsAfter = (session: Pick<StudySession, 'mode' | 'plan'>): boolean =>
	session.mode === 'check' && parsePlan(session.plan).composed;

/** The relearning segments that follow a finished check session of a composed day. */
export async function relearningAfter(
	db: Db,
	course: Pick<Course, 'policyVersion'>,
	session: StudySession
): Promise<Segment[]> {
	if (!relearnsAfter(session)) return [];
	const maxTasks = (await coursePolicy(db, course)).relearning.max_tasks;
	if (!(maxTasks > 0)) return [];
	const attempts = await listSessionAttempts(db, session.id);
	const withSkill = await Promise.all(
		attempts.map(async (attempt) => ({
			itemId: attempt.itemId,
			outcome: attempt.outcome,
			// The primary skill sorts first.
			skillId: (await findServerItem(db, attempt.itemId))?.skillIds[0] ?? null
		}))
	);
	return relearningSegments(withSkill, maxTasks);
}

/**
 * The relearning session grows like practice, one task at a time, another variant each time and
 * never the check that failed, until an answer is correct or the limit is reached.
 */
export async function extendRelearningPlan(
	db: Db,
	session: StudySession,
	plan: StudyPlan,
	attempts: readonly Attempt[]
): Promise<{ session: StudySession; plan: StudyPlan }> {
	if (session.endedAt !== null || plan.skillId === null) return { session, plan };
	if (relearningDone(plan, attempts)) {
		// Done: the session has the tasks it has.
		return { session, plan: { ...plan, target: plan.itemIds.length } };
	}
	const decided = new Set(
		attempts.filter((attempt) => attempt.outcome !== 'pending').map((attempt) => attempt.itemId)
	);
	if (plan.itemIds.some((id) => !decided.has(id))) return { session, plan };
	const itemId = await nextPracticeItem(db, {
		userId: session.userId,
		courseId: session.courseId,
		skillId: plan.skillId,
		difficulty: plan.difficulty,
		inSession: [...plan.itemIds, ...plan.avoid]
	});
	if (itemId === null) return { session, plan: { ...plan, target: plan.itemIds.length } };
	await appendPlanItem(db, session.id, itemId, plan.itemIds.length);
	const fresh = (await findStudySession(db, session.id)) ?? session;
	return { session: fresh, plan: parsePlan(fresh.plan) };
}
