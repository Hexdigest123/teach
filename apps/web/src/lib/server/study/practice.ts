import { error } from '@sveltejs/kit';
import {
	appendPlanItem,
	findSkill,
	findStudySession,
	listSkillPracticeItems,
	loadPracticeHistory,
	startStudySession,
	type Attempt,
	type Db,
	type StudySession
} from '@teach/db';
import {
	directionFor,
	kindOfAnswer,
	pickPracticeItem,
	type DifficultyChoice
} from '#lib/study/difficulty.ts';
import { studiedCourse } from './access.ts';
import { parsePlan, planJson, type StudyPlan } from './plan.ts';
import type { StudyDeps } from './service.ts';

/** How many tasks a practice session has when the learner starts one by choice. */
export const PRACTICE_TASKS = 5;

/**
 * The next practice task of a skill: unseen variants first, near the difficulty the success
 * rate asks for (docs/03: 75 to 85 percent), kinds alternating. Null when the skill has no task
 * that is not already in this session.
 */
export async function nextPracticeItem(
	db: Db,
	userId: string,
	courseId: string,
	skillId: string,
	difficulty: DifficultyChoice,
	inSession: readonly string[],
	lastKind: 'conceptual' | 'procedural' | null
): Promise<string | null> {
	const [candidates, history] = await Promise.all([
		listSkillPracticeItems(db, courseId, skillId),
		loadPracticeHistory(db, userId, courseId, skillId)
	]);
	const taken = new Set(inSession);
	const decided = history.recent.filter(
		(entry) =>
			entry.outcome === 'correct' || entry.outcome === 'incorrect' || entry.outcome === 'partial'
	);
	// A task that went well with at most the first hint is a success; one that needed more is not.
	const results = decided.map(
		(entry) => entry.outcome === 'correct' && entry.hintRung <= 1 && !entry.revealed
	);
	const pool = candidates
		.filter((candidate) => !taken.has(candidate.itemId))
		.map((candidate) => ({ ...candidate, seen: history.seen.has(candidate.itemId) }));
	return pickPracticeItem(pool, {
		direction: directionFor(results, difficulty),
		lastKind: lastKind ?? (decided.length > 0 ? kindOfAnswer(decided.at(-1)!.answerType) : null)
	});
}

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
	const first = await nextPracticeItem(
		deps.db,
		user!.id,
		course.id,
		found.id,
		input.difficulty,
		[],
		null
	);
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
	if (open || plan.itemIds.length >= plan.target) return { session, plan };
	const itemId = await nextPracticeItem(
		db,
		session.userId,
		session.courseId,
		plan.skillId,
		plan.difficulty,
		plan.itemIds,
		null
	);
	if (itemId === null) return { session, plan };
	await appendPlanItem(db, session.id, itemId, plan.itemIds.length);
	const fresh = (await findStudySession(db, session.id)) ?? session;
	return { session: fresh, plan: parsePlan(fresh.plan) };
}
