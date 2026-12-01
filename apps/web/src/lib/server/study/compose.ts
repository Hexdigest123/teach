import { error, redirect } from '@sveltejs/kit';
import {
	chooseVariant,
	composeSession,
	composerSkills,
	makeGraph,
	selectExamSet,
	type ExamBlueprintTask,
	type AnswerType
} from '@teach/core';
import {
	findSkill,
	lastAttemptTimes,
	listSkillPracticeItems,
	listActiveItemsWithPurpose,
	listActiveProofItems,
	listSkills,
	listSkillEdges,
	loadComposerState,
	loadStudySettings,
	startStudySession,
	type Db,
	type StudySession
} from '@teach/db';
import { studiedCourse } from './access.ts';
import { expectedMinutesBySkill, isCheckItem, mergeSeen } from './check-pool.ts';
import {
	planJson,
	planOfSegment,
	proofChecksOf,
	proofPath,
	segmentsOf,
	type Segment
} from './plan.ts';
import type { StudyDeps } from './service.ts';

/** The exam is near when it is within this many days: exam mode is then offered first. */
export const EXAM_NEAR_DAYS = 14;

const DAY_MS = 86_400_000;

/** Whole days from `now` to an exam date (`YYYY-MM-DD`, UTC); null without a date. */
export function daysToExam(examDate: string | null, now: number): number | null {
	if (examDate === null) return null;
	const day = Date.parse(`${examDate}T00:00:00Z`);
	return Number.isFinite(day) ? Math.ceil((day - now) / DAY_MS) : null;
}

export const examIsNear = (examDate: string | null, now: number): boolean => {
	const days = daysToExam(examDate, now);
	return days !== null && days >= 0 && days <= EXAM_NEAR_DAYS;
};

/**
 * What the composer plans for this learner now (due checks first, then the introductions that
 * fit, each with its practice), and the check variant it would serve for each skill.
 */
async function composeNow(db: Db, user: { id: string } | null, courseId: string, now: number) {
	const course = await studiedCourse(db, user, courseId);
	const [settings, edges, items] = await Promise.all([
		loadStudySettings(db, user!.id, course.id),
		listSkillEdges(db, course.id),
		listActiveItemsWithPurpose(db, course.id)
	]);
	const checks = items.filter(isCheckItem);
	const requires = edges.filter((edge) => edge.type === 'requires');
	const state = await loadComposerState(db, user!.id, course.id, {
		edges: requires,
		examDate: settings.examDate,
		targetRetention: settings.targetRetention
	});
	const ids = state.course.skills.map((skill) => skill.id);
	const available = new Set(items.map((entry) => entry.skillId));
	const skills = composerSkills({
		course: state.course,
		states: state.states,
		available,
		confusable: edges
			.filter((edge) => edge.type === 'confusable')
			.map((edge) => ({ a: edge.from, b: edge.to })),
		// The time of a check is the expected time of the items it is drawn from.
		minutesPerTask: expectedMinutesBySkill(checks)
	});
	const graph = makeGraph(ids, requires);
	const plan = composeSession({
		now,
		policy: state.policy,
		skills,
		graph,
		examDate: settings.examDate,
		targetRetention: settings.targetRetention,
		budgetMinutes: settings.dailyMinutes
	});

	const seen = mergeSeen(await lastAttemptTimes(db, user!.id, course.id));
	const seed = Math.floor(now / 1000);
	const checkItemFor = (skillId: string): string | null =>
		chooseVariant(
			checks
				.filter((entry) => entry.skillId === skillId)
				.map((entry) => ({ itemId: entry.itemId, lastSeenAt: seen.get(entry.itemId) ?? null })),
			seed
		);
	return { course, plan, checkItemFor };
}

/**
 * Today's session: what the composer plans for this learner now, cut into sessions of one mode
 * each. The first is opened; the rest wait in its plan and start one after another.
 */
export async function startTodaySession(
	deps: StudyDeps,
	user: { id: string } | null,
	courseId: string,
	now = Date.now()
): Promise<StudySession> {
	const { db } = deps;
	const { course, plan, checkItemFor } = await composeNow(db, user, courseId, now);
	const [first, ...rest] = segmentsOf(plan.tasks, checkItemFor);
	if (!first) {
		// A day of checks whose tasks are proofs has no session: the proof is answered on its own screen.
		const proofs = await listActiveProofItems(db, course.id);
		const [proof] = proofChecksOf(
			plan.tasks,
			checkItemFor,
			(skillId) => proofs.find((entry) => entry.skillId === skillId)?.itemId ?? null
		);
		if (proof !== undefined) redirect(303, proofPath(course.id, proof));
		error(409, 'Nothing to study today');
	}
	return startStudySession(db, {
		userId: user!.id,
		courseId: course.id,
		mode: first.mode,
		plan: planJson(planOfSegment(first, rest, first.count))
	});
}

/** What the practice hub offers: the checks of the skills due now, one task per skill. */
export interface DueReview {
	/** The check items of the due skills, in the order the composer plans them. */
	itemIds: string[];
	/** The minutes the composer expects them to take. */
	minutes: number;
}

/**
 * The checks the composer plans now for the skills that are due, those that have a check task to
 * serve: what the practice hub counts and what its session serves, so that a hub that offers the
 * session never ends in having nothing to start.
 */
export async function dueReview(
	db: Db,
	user: { id: string } | null,
	courseId: string,
	now = Date.now()
): Promise<DueReview> {
	const { plan, checkItemFor } = await composeNow(db, user, courseId, now);
	const itemIds: string[] = [];
	let minutes = 0;
	for (const task of plan.tasks) {
		if (task.kind !== 'check') continue;
		const itemId = checkItemFor(task.skillId);
		if (itemId === null) continue;
		itemIds.push(itemId);
		minutes += task.minutes;
	}
	return { itemIds, minutes };
}

/**
 * The practice hub: the checks of `dueReview` as one check session, without introductions and
 * without relearning after it. It changes nothing on the lesson path. Null when nothing is due
 * (any more, since the hub was shown).
 */
export async function startReviewDueSession(
	deps: StudyDeps,
	user: { id: string } | null,
	courseId: string,
	now = Date.now()
): Promise<StudySession | null> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const { itemIds } = await dueReview(db, user, course.id, now);
	if (itemIds.length === 0) return null;
	return startStudySession(db, {
		userId: user!.id,
		courseId: course.id,
		mode: 'check',
		plan: planJson({ itemIds, composed: false, hub: true })
	});
}

/**
 * The blueprint of the exam: where no old exams are processed yet, every active item stands for
 * its skill and its answer type, weighted by the exam weight of the skill (equal weights when
 * none is set). With old exams processed, their tasks replace this.
 */
export function blueprintOf(
	items: readonly { skillId: string; answerType: string }[],
	weights: ReadonlyMap<string, number>
): ExamBlueprintTask[] {
	const anyWeight = [...weights.values()].some((weight) => weight > 0);
	const counts = new Map<string, { skillId: string; answerType: AnswerType; n: number }>();
	for (const entry of items) {
		const key = `${entry.skillId}:${entry.answerType}`;
		const cell = counts.get(key) ?? {
			skillId: entry.skillId,
			answerType: entry.answerType as AnswerType,
			n: 0
		};
		cell.n += 1;
		counts.set(key, cell);
	}
	return [...counts.values()].map((cell) => ({
		skillId: cell.skillId,
		answerType: cell.answerType,
		points: anyWeight ? (weights.get(cell.skillId) ?? 0) * cell.n : cell.n
	}));
}

/**
 * Exam mode: one session of checks drawn like the old exams, as many as the learner's daily
 * time holds. It is a check session in every respect that matters: no tutor, no hints.
 */
export async function startExamSession(
	deps: StudyDeps,
	user: { id: string } | null,
	courseId: string,
	now = Date.now()
): Promise<StudySession> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const [settings, pool, skills, attempted] = await Promise.all([
		loadStudySettings(db, user!.id, course.id),
		listActiveItemsWithPurpose(db, course.id),
		listSkills(db, course.id),
		lastAttemptTimes(db, user!.id, course.id)
	]);
	const items = pool.filter(isCheckItem);
	const seen = mergeSeen(attempted);
	if (items.length === 0) error(409, 'The course has no tasks yet');
	const count = Math.min(items.length, Math.max(5, Math.floor(settings.dailyMinutes / 2)));
	const selection = selectExamSet({
		blueprint: blueprintOf(items, new Map(skills.map((skill) => [skill.id, skill.examWeight]))),
		candidates: items.map((entry) => ({
			itemId: entry.itemId,
			skillId: entry.skillId,
			answerType: entry.answerType as AnswerType,
			lastSeenAt: seen.get(entry.itemId) ?? null
		})),
		count,
		seed: Math.floor(now / 1000)
	});
	if (selection.itemIds.length === 0) error(409, 'The course has no tasks yet');
	return startStudySession(db, {
		userId: user!.id,
		courseId: course.id,
		mode: 'check',
		plan: planJson({ itemIds: selection.itemIds, composed: false })
	});
}

/** The practice tasks that follow an introduction. */
const PRACTICE_AFTER_INTRODUCTION = 2;

/**
 * Introduces a skill the learner chose, without waiting for the composer (the skill page offers
 * it as "introduce anyway"): the introduction, then practice on the skill when it has tasks.
 * The level of the introduction is the one the learner's state of the skill gives.
 */
export async function startIntroduction(
	deps: StudyDeps,
	user: { id: string } | null,
	courseId: string,
	skillId: string
): Promise<StudySession> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);
	const found = await findSkill(db, skillId);
	if (!found || found.courseId !== course.id || found.status === 'retired') error(404, 'Not found');
	const [settings, tasks, edges] = await Promise.all([
		loadStudySettings(db, user!.id, course.id),
		listSkillPracticeItems(db, course.id, found.id),
		listSkillEdges(db, course.id)
	]);
	const state = await loadComposerState(db, user!.id, course.id, {
		edges: edges.filter((edge) => edge.type === 'requires'),
		examDate: settings.examDate,
		targetRetention: settings.targetRetention
	});
	const rest: Segment[] =
		tasks.length === 0
			? []
			: [
					{
						mode: 'practice',
						skillId: found.id,
						itemIds: [],
						count: PRACTICE_AFTER_INTRODUCTION,
						expertise: null
					}
				];
	const first: Segment = {
		mode: 'introduce',
		skillId: found.id,
		itemIds: [],
		count: 0,
		expertise: state.states.get(found.id)?.expertise ?? 'novice'
	};
	return startStudySession(db, {
		userId: user!.id,
		courseId: course.id,
		mode: 'introduce',
		plan: planJson(planOfSegment(first, rest, 0))
	});
}
