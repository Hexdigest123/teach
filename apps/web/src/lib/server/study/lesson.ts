import { canDoInCourse, skillNodeKey, testOutNodes, testOutSkills } from '@teach/core';
import {
	applyChestXp,
	lastAttemptTimes,
	listActiveItemsWithPurpose,
	listFlaggedItemIds,
	listSessionAttempts,
	listSkillStates,
	recordPathPasses,
	startFollowerSession,
	startStudySession,
	type Db,
	type StudySession
} from '@teach/db';
import type { PathNodeView, PathView } from '#lib/components/path/types.ts';
import { memberMayDo } from '../courses/access.ts';
import { loadPath, nodeByKey } from '../path/load.ts';
import { studiedCourse } from './access.ts';
import {
	afterRound,
	checkLessonItems,
	LESSON_TASKS,
	reviewGroups,
	reviewOrder,
	skillLessonItems,
	spreadAcross,
	testOutFailed,
	type LessonCandidate
} from './lesson-rules.ts';
import {
	planJson,
	TEST_OUT_MAX_MISTAKES,
	type LessonPlan,
	type StudyPlan,
	type TestOutPlan
} from './plan.ts';
import type { StudyDeps } from './service.ts';

/** Why a node or a test-out cannot be started, with the status the start action answers. */
export type StartRefusal =
	| { status: 404; reason: 'node' | 'unit' }
	| { status: 403; reason: 'locked' }
	| { status: 422; reason: 'preparing' | 'test-out' }
	| { status: 409; reason: 'empty' };

export type NodeStart =
	| { kind: 'session'; session: StudySession }
	/** A chest: nothing to answer, it is opened at once. */
	| { kind: 'chest'; nodeKey: string }
	| { kind: 'refused'; refusal: StartRefusal };

/**
 * Whether the person may work on the course outside the lesson path: the people who build it (to
 * try its tasks), not its learners, whose way through it is the path.
 */
export async function mayStudyFreely(
	db: Db,
	user: { id: string },
	courseId: string
): Promise<boolean> {
	const { role } = await memberMayDo(db, user, courseId, 'study');
	return canDoInCourse(role, 'edit_content');
}

/**
 * Whether the person may practise one skill on its own (from its page, or the practice hub): once
 * the check of the skill on their lesson path is passed, and always if they build the course.
 * Before that the path holds the skill locked, and practising it would go round the lock.
 */
export async function mayPractiseSkill(
	db: Db,
	user: { id: string },
	courseId: string,
	skillId: string
): Promise<boolean> {
	if (await mayStudyFreely(db, user, courseId)) return true;
	const path = await loadPath(db, user.id, courseId);
	return nodeByKey(path, skillNodeKey(skillId, 'check'))?.state === 'done';
}

/** The items of the course a lesson may draw from, and when the learner last saw each. */
async function lessonPool(
	db: Db,
	userId: string,
	courseId: string
): Promise<{ candidates: LessonCandidate[]; seen: Map<string, number> }> {
	const [rows, seen] = await Promise.all([
		listActiveItemsWithPurpose(db, courseId),
		lastAttemptTimes(db, userId, courseId)
	]);
	return { candidates: rows, seen };
}

/** The skills of the units given that can be learned: those whose nodes are not in preparation. */
const readySkills = (units: PathView['units']): string[] => [
	...new Set(
		units.flatMap((unit) =>
			unit.nodes.flatMap((node) =>
				node.skillId !== null && node.state !== 'preparing' ? [node.skillId] : []
			)
		)
	)
];

/**
 * Records a chest as opened and credits its bonus once. The game layer is read-only toward the
 * rest of the system: if crediting fails, the pass stands and the next rebuild of the game
 * counts the chest from it.
 */
async function openChest(db: Db, userId: string, courseId: string, nodeKey: string) {
	await recordPathPasses(db, userId, courseId, [{ nodeKey, kind: 'chest', sessionId: null }]);
	try {
		await applyChestXp(db, userId, courseId, nodeKey);
	} catch {
		// Counted by the next rebuild.
	}
}

/** The tasks of the first round of a lesson node, fixed when it starts. */
async function firstRound(
	db: Db,
	userId: string,
	courseId: string,
	path: PathView,
	node: PathNodeView,
	now: Date
): Promise<string[]> {
	const { candidates, seen } = await lessonPool(db, userId, courseId);
	if (node.kind === 'review') {
		const unit = path.units.find((entry) => entry.id === node.unitId);
		const states = await listSkillStates(db, userId, courseId);
		const order = reviewOrder(readySkills(unit ? [unit] : []), states, now.getTime());
		return spreadAcross(reviewGroups(order, candidates, seen), LESSON_TASKS.review);
	}
	if (node.skillId === null || node.kind === 'chest') return [];
	return node.kind === 'check'
		? checkLessonItems(node.skillId, candidates, seen)
		: skillLessonItems(node.kind, node.skillId, candidates, seen);
}

/**
 * Starts a node of the learner's lesson path: the current one, or a done one again (a replay,
 * which records nothing). A locked node and one in preparation are refused. An introduction is
 * its introduction screen, then a round of up to 3 tasks; a practice lesson is a practice round
 * of 5; a check is a round in check mode of up to 4, so that the schedule grades it; a review is
 * a check-mode round of up to 8 over the unit's skills, those due or weak first. A chest opens at
 * once and starts no session.
 */
export async function startNode(
	deps: StudyDeps,
	user: { id: string } | null,
	courseId: string,
	nodeKey: string,
	now: Date = new Date()
): Promise<NodeStart> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const userId = user!.id;
	const path = await loadPath(db, userId, course.id, now);
	const node = nodeByKey(path, nodeKey);
	if (!node) return { kind: 'refused', refusal: { status: 404, reason: 'node' } };
	if (node.state === 'preparing') {
		return { kind: 'refused', refusal: { status: 422, reason: 'preparing' } };
	}
	if (node.state === 'locked')
		return { kind: 'refused', refusal: { status: 403, reason: 'locked' } };
	const replay = node.state === 'done';
	if (node.kind === 'chest') {
		if (!replay) await openChest(db, userId, course.id, node.key);
		return { kind: 'chest', nodeKey: node.key };
	}
	const items = await firstRound(db, userId, course.id, path, node, now);
	// A node is ready only when its lesson has tasks (`readyNodeKeys`); they may have gone since.
	if (items.length === 0) {
		return { kind: 'refused', refusal: { status: 409, reason: 'empty' } };
	}
	const lesson: LessonPlan = {
		nodeKey: node.key,
		kind: node.kind,
		round: node.kind === 'intro' ? 0 : 1,
		replay
	};
	if (node.kind === 'intro') {
		const state = (await listSkillStates(db, userId, course.id)).find(
			(entry) => entry.skillId === node.skillId
		);
		return {
			kind: 'session',
			session: await startStudySession(db, {
				userId,
				courseId: course.id,
				mode: 'introduce',
				plan: planJson({
					skillId: node.skillId,
					expertise: state?.expertise ?? 'novice',
					lesson,
					// The first round waits in the plan until the introduction is done.
					rest:
						items.length === 0
							? []
							: [
									{
										mode: 'practice',
										skillId: node.skillId,
										itemIds: items,
										count: items.length,
										expertise: null
									}
								]
				})
			})
		};
	}
	return {
		kind: 'session',
		session: await startStudySession(db, {
			userId,
			courseId: course.id,
			mode: node.kind === 'practice' ? 'practice' : 'check',
			plan: planJson({ itemIds: items, skillId: node.skillId, lesson })
		})
	};
}

/**
 * Starts the test-out of a locked unit ("Jump here?"): a check-mode session of up to 12 tasks
 * spread over the skills of every unit from the current one up to the one before it. It ends at
 * the third mistake; passed, it records every node before the unit.
 */
export async function startTestOut(
	deps: StudyDeps,
	user: { id: string } | null,
	courseId: string,
	unitId: string,
	now: Date = new Date()
): Promise<
	{ kind: 'session'; session: StudySession } | { kind: 'refused'; refusal: StartRefusal }
> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const userId = user!.id;
	const path = await loadPath(db, userId, course.id, now);
	const unit = path.units.find((entry) => entry.id === unitId);
	if (!unit) return { kind: 'refused', refusal: { status: 404, reason: 'unit' } };
	if (!unit.testOut) return { kind: 'refused', refusal: { status: 422, reason: 'test-out' } };
	const asked = new Set(testOutSkills(path.units, unit.id));
	const skills = readySkills(path.units).filter((skillId) => asked.has(skillId));
	const { candidates, seen } = await lessonPool(db, userId, course.id);
	const items = spreadAcross(reviewGroups(skills, candidates, seen), LESSON_TASKS.testOut);
	if (items.length === 0) return { kind: 'refused', refusal: { status: 409, reason: 'empty' } };
	const testOut: TestOutPlan = { unitId: unit.id, maxMistakes: TEST_OUT_MAX_MISTAKES };
	return {
		kind: 'session',
		session: await startStudySession(db, {
			userId,
			courseId: course.id,
			mode: 'check',
			plan: planJson({ itemIds: items, testOut })
		})
	};
}

/**
 * A finished test-out: passed with at most the mistakes it allows, it records a pass of every
 * node before its unit that is not done yet. Failed, it changes nothing. Asking again records
 * nothing new.
 */
export async function finishTestOut(
	db: Db,
	session: StudySession,
	testOut: TestOutPlan
): Promise<boolean> {
	const attempts = await listSessionAttempts(db, session.id);
	if (testOutFailed(testOut, attempts)) return false;
	const path = await loadPath(db, session.userId, session.courseId);
	const keys = testOutNodes(path.units, testOut.unitId);
	await recordPathPasses(
		db,
		session.userId,
		session.courseId,
		keys.map((nodeKey) => ({ nodeKey, kind: 'test_out' as const, sessionId: session.id }))
	);
	return true;
}

/**
 * What follows a finished session of a lesson. After the introduction, the first round. After a
 * round, the tasks not answered correctly come back as a practice round of their own, until none
 * is; then the lesson is passed and its pass recorded (not for a replay), and nothing follows. A
 * task the learner flagged as faulty does not come back.
 */
export async function nextLessonRound(
	db: Db,
	session: StudySession,
	plan: StudyPlan,
	lesson: LessonPlan
): Promise<StudySession | null> {
	const next = (mode: 'practice' | 'check', itemIds: string[], round: number) =>
		startFollowerSession(db, session, {
			userId: session.userId,
			courseId: session.courseId,
			mode,
			plan: planJson({
				itemIds,
				skillId: plan.skillId,
				lesson: { ...lesson, round },
				parent: session.id
			})
		});
	const pass = async () => {
		if (lesson.replay) return null;
		await recordPathPasses(db, session.userId, session.courseId, [
			{ nodeKey: lesson.nodeKey, kind: 'lesson', sessionId: session.id }
		]);
		return null;
	};
	if (session.mode === 'introduce') {
		const [first] = plan.rest;
		if (!first || first.itemIds.length === 0) return pass();
		return next(first.mode === 'check' ? 'check' : 'practice', first.itemIds, 1);
	}
	const [attempts, flagged] = await Promise.all([
		listSessionAttempts(db, session.id),
		listFlaggedItemIds(db, session.userId, session.courseId, plan.itemIds)
	]);
	const end = afterRound(lesson, plan.itemIds, attempts, new Set(flagged));
	// Retry rounds are practice, also after a check: the schedule graded the first answers.
	if (end.next === 'retry') return next('practice', end.itemIds, end.round);
	return pass();
}
