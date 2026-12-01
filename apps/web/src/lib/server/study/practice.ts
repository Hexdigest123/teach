import { error } from '@sveltejs/kit';
import type { PolicyParams } from '@teach/core';
import {
	appendPlanItem,
	findCourse,
	findSkill,
	findStudySession,
	getPolicy,
	listSkillItemAnswers,
	listSkillPracticeItems,
	loadPracticeHistory,
	startStudySession,
	type Attempt,
	type Db,
	type StudySession
} from '@teach/db';
import {
	bandOf,
	directionFor,
	empiricalSuccess,
	kindOfTask,
	learnerOffset,
	pickPracticeItem,
	type DifficultyChoice,
	type PracticeBand
} from '#lib/study/difficulty.ts';
import { studiedCourse } from './access.ts';
import { parsePlan, planJson, type StudyPlan } from './plan.ts';
import type { StudyDeps } from './service.ts';

/** How many tasks a practice session has when the learner starts one by choice. */
export const PRACTICE_TASKS = 5;

/**
 * How many unseen check variants of a skill practice and relearning leave for checks (a planning
 * figure, not policy): the last one is never spent on practice.
 */
export const UNSEEN_CHECKS_KEPT = 1;

/** The practice band of the course's own policy; a course whose policy is missing is an error, never a default. */
export async function practiceBandOf(db: Db, courseId: string): Promise<PracticeBand> {
	const found = await findCourse(db, courseId);
	const policy = found ? await getPolicy(db, found.policyVersion) : undefined;
	if (!policy) throw new Error('the policy of the course is missing');
	return bandOf(policy.params as PolicyParams);
}

/**
 * The next practice task of a skill: practice items before check items, unseen practice variants
 * first and seen check variants before unseen ones, never the last unseen check variant,
 * at the success rate the course's policy aims for (estimated from how all learners did on the
 * items, `empiricalSuccess`), kinds alternating. Right after a revealed solution another variant
 * of the same template comes first, of the same kind. Null when the skill has no task that is not
 * already in this session.
 */
export async function nextPracticeItem(
	db: Db,
	input: {
		userId: string;
		courseId: string;
		skillId: string;
		difficulty: DifficultyChoice;
		inSession: readonly string[];
	}
): Promise<string | null> {
	const [candidates, history, answers, band] = await Promise.all([
		listSkillPracticeItems(db, input.courseId, input.skillId),
		loadPracticeHistory(db, input.userId, input.courseId, input.skillId),
		listSkillItemAnswers(db, input.courseId, input.skillId),
		practiceBandOf(db, input.courseId)
	]);
	const estimates = empiricalSuccess(answers, band);
	const taken = new Set(input.inSession);
	const decided = history.recent.filter(
		(entry) =>
			entry.outcome === 'correct' || entry.outcome === 'incorrect' || entry.outcome === 'partial'
	);
	// A task that went well with at most the first hint, no solution and no tutor is a success.
	const success = (entry: (typeof decided)[number]) =>
		entry.outcome === 'correct' && entry.hintRung <= 1 && !entry.revealed && !entry.tutored;
	const results = decided.map(success);
	const offset = learnerOffset(
		decided.map((entry) => ({
			success: success(entry),
			p: estimates.get(entry.itemId)?.p ?? null
		})),
		band
	);
	const last = decided.at(-1);
	const revealed = last?.revealed === true;
	const pool = candidates
		.filter((candidate) => !taken.has(candidate.itemId))
		.map((candidate) => ({
			itemId: candidate.itemId,
			templateId: candidate.templateId,
			expectedSeconds: candidate.expectedSeconds,
			answerType: candidate.answerType,
			purpose: candidate.purpose,
			kind: kindOfTask(candidate),
			seen: history.seen.has(candidate.itemId),
			success: estimates.get(candidate.itemId)
		}));
	return pickPracticeItem(pool, {
		direction: directionFor(results, band, input.difficulty),
		choice: input.difficulty,
		band,
		offset,
		// After a revealed solution the next task is like it: same template, same kind.
		lastKind: last && !revealed ? kindOfTask(last) : null,
		sameTemplateAs: revealed ? last.templateId : null,
		keepUnseenChecks: UNSEEN_CHECKS_KEPT
	});
}

/**
 * Tasks a session may have beyond its number: one for each task whose solution was revealed,
 * so that a revealed solution is always followed by another variant, at most the number again.
 */
export const extraAfterReveals = (
	target: number,
	attempts: readonly Pick<Attempt, 'revealed' | 'outcome'>[]
): number =>
	Math.min(
		attempts.filter((entry) => entry.revealed && entry.outcome !== 'pending').length,
		target
	);

/** Starts a practice session on one skill of the course. */
export async function startPracticeSession(
	deps: StudyDeps,
	user: { id: string } | null,
	courseId: string,
	input: { skillId: string; difficulty: DifficultyChoice; count?: number }
): Promise<StudySession> {
	const course = await studiedCourse(deps.db, user, courseId);
	const found = await findSkill(deps.db, input.skillId);
	if (!found || found.courseId !== course.id || found.status === 'retired') {
		error(404, 'Not found');
	}
	const first = await nextPracticeItem(deps.db, {
		userId: user!.id,
		courseId: course.id,
		skillId: found.id,
		difficulty: input.difficulty,
		inSession: []
	});
	if (first === null) error(409, 'The skill has no tasks to practise with yet');
	return startStudySession(deps.db, {
		userId: user!.id,
		courseId: course.id,
		mode: 'practice',
		plan: planJson({
			itemIds: [first],
			skillId: found.id,
			target: input.count ?? PRACTICE_TASKS,
			difficulty: input.difficulty
		})
	});
}

/**
 * A practice session grows as the learner goes: when every task so far is answered and the
 * session has not reached its number of tasks, the next one is chosen from how the last ones
 * went, and added to the plan. Returns the session as it stands afterwards.
 */
export async function extendPracticePlan(
	db: Db,
	session: StudySession,
	plan: StudyPlan,
	attempts: readonly Attempt[]
): Promise<{ session: StudySession; plan: StudyPlan }> {
	if (session.endedAt !== null || plan.skillId === null || plan.target === null) {
		return { session, plan };
	}
	const decided = new Set(
		attempts.filter((attempt) => attempt.outcome !== 'pending').map((attempt) => attempt.itemId)
	);
	const open = plan.itemIds.some((id) => !decided.has(id));
	if (open) return { session, plan };
	// A revealed solution earns the session one more task (T9), so that a variant follows it.
	const length = plan.target + extraAfterReveals(plan.target, attempts);
	if (plan.itemIds.length >= length) return { session, plan };
	const itemId = await nextPracticeItem(db, {
		userId: session.userId,
		courseId: session.courseId,
		skillId: plan.skillId,
		difficulty: plan.difficulty,
		inSession: plan.itemIds
	});
	if (itemId === null) return { session, plan };
	await appendPlanItem(db, session.id, itemId, plan.itemIds.length);
	const fresh = (await findStudySession(db, session.id)) ?? session;
	return { session: fresh, plan: parsePlan(fresh.plan) };
}
