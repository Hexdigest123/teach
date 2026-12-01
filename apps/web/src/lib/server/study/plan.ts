import { pathNodeKinds, type PathNodeKind, type PlanTask } from '@teach/core';
import { isDifficultyChoice, type DifficultyChoice } from '#lib/study/difficulty.ts';
import { clampRung } from '#lib/study/hints.ts';

/** One stretch of a composed session: all of one mode, so that a session has exactly one mode. */
export interface Segment {
	mode: 'check' | 'practice' | 'introduce';
	skillId: string | null;
	/** Check: the tasks, in order. Practice: empty; the tasks are chosen as the learner goes. */
	itemIds: string[];
	/** Practice: how many tasks. */
	count: number;
	expertise: 'novice' | 'intermediate' | 'advanced' | null;
	/** Practice after a failed check: it ends at the first correct answer. */
	relearning?: boolean;
	/** Items the practice must not serve: the checks that failed or were still pending. */
	avoid?: string[];
	/** Relearning: the check session whose verdicts on `avoid` decide whether it is still needed. */
	checkSession?: string;
}

/**
 * A session that is one round of a lesson of the lesson path. Round 1 serves the planned tasks
 * (an introduction before it is round 0); each later round serves the tasks of the round before
 * that were not answered correctly. `replay`: the node was passed before, so passing it records
 * nothing.
 */
export interface LessonPlan {
	nodeKey: string;
	kind: Exclude<PathNodeKind, 'chest'>;
	round: number;
	replay: boolean;
}

/** A test-out of the units before `unitId`: it fails at mistake `maxMistakes + 1`. */
export interface TestOutPlan {
	unitId: string;
	maxMistakes: number;
}

/** The mistakes a test-out allows: the third one ends it. */
export const TEST_OUT_MAX_MISTAKES = 2;

/**
 * What `study_session.plan` holds, whatever the mode. Read tolerantly: a plan of an older
 * session (`itemIds` only) is still a plan.
 */
export interface StudyPlan {
	itemIds: string[];
	/** Practice and introduction: the skill the session is about. */
	skillId: string | null;
	/** Practice: how many tasks the session has in the end. */
	target: number | null;
	difficulty: DifficultyChoice;
	/** The rung of the hint ladder reached per item. Written by `climbHint` only. */
	hints: Record<string, number>;
	/** Items the tutor was asked about before their answer was sent. Written by `markTutored` only. */
	tutored: string[];
	/** The segments that follow when this one is done. */
	rest: Segment[];
	expertise: Segment['expertise'];
	composed: boolean;
	/** The session of the same day this one follows, when it is the next segment of a composed plan. */
	parent: string | null;
	/** Practice after a failed check: it ends at the first correct answer or at `target`. */
	relearning: boolean;
	/** Items this session must not serve. */
	avoid: string[];
	/** Relearning: the check session it follows (null in plans stored before this was kept). */
	checkSession: string | null;
	/** A round of a lesson of the lesson path; null for any other session. */
	lesson: LessonPlan | null;
	/** A test-out of the lesson path; null for any other session. */
	testOut: TestOutPlan | null;
	/** Started from the practice hub (the due checks); it changes nothing on the path. */
	hub: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const strings = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];

const expertiseOf = (value: unknown): Segment['expertise'] =>
	value === 'novice' || value === 'intermediate' || value === 'advanced' ? value : null;

function segmentOf(value: unknown): Segment | null {
	if (!isRecord(value)) return null;
	const mode = value.mode;
	if (mode !== 'check' && mode !== 'practice' && mode !== 'introduce') return null;
	return {
		mode,
		skillId: typeof value.skillId === 'string' ? value.skillId : null,
		itemIds: strings(value.itemIds),
		count: typeof value.count === 'number' ? Math.max(0, Math.floor(value.count)) : 0,
		expertise: expertiseOf(value.expertise),
		...(value.relearning === true
			? {
					relearning: true,
					avoid: strings(value.avoid),
					...(typeof value.checkSession === 'string' ? { checkSession: value.checkSession } : {})
				}
			: {})
	};
}

function lessonOf(value: unknown): LessonPlan | null {
	if (!isRecord(value) || typeof value.nodeKey !== 'string') return null;
	const kind = value.kind;
	if (kind === 'chest' || !(pathNodeKinds as readonly unknown[]).includes(kind)) return null;
	return {
		nodeKey: value.nodeKey,
		kind: kind as LessonPlan['kind'],
		round: typeof value.round === 'number' ? Math.max(0, Math.floor(value.round)) : 1,
		replay: value.replay === true
	};
}

function testOutOf(value: unknown): TestOutPlan | null {
	if (!isRecord(value) || typeof value.unitId !== 'string') return null;
	return {
		unitId: value.unitId,
		maxMistakes:
			typeof value.maxMistakes === 'number'
				? Math.max(0, Math.floor(value.maxMistakes))
				: TEST_OUT_MAX_MISTAKES
	};
}

export function parsePlan(raw: unknown): StudyPlan {
	const plan = isRecord(raw) ? raw : {};
	const hints: Record<string, number> = {};
	if (isRecord(plan.hints)) {
		for (const [itemId, rung] of Object.entries(plan.hints)) hints[itemId] = clampRung(rung);
	}
	return {
		itemIds: strings(plan.itemIds),
		skillId: typeof plan.skillId === 'string' ? plan.skillId : null,
		target: typeof plan.target === 'number' ? Math.max(0, Math.floor(plan.target)) : null,
		difficulty: isDifficultyChoice(plan.difficulty) ? plan.difficulty : 'auto',
		hints,
		tutored: strings(plan.tutored),
		rest: Array.isArray(plan.rest)
			? plan.rest.flatMap((entry) => {
					const segment = segmentOf(entry);
					return segment ? [segment] : [];
				})
			: [],
		expertise: expertiseOf(plan.expertise),
		composed: plan.composed === true,
		parent: typeof plan.parent === 'string' ? plan.parent : null,
		relearning: plan.relearning === true,
		avoid: strings(plan.avoid),
		checkSession: typeof plan.checkSession === 'string' ? plan.checkSession : null,
		lesson: lessonOf(plan.lesson),
		testOut: testOutOf(plan.testOut),
		hub: plan.hub === true
	};
}

/**
 * Whether a session's plan is an introduction with a screen of its own (`/courses/[id]/introduce`,
 * `diagnose/introduce.ts`): it holds the steps the learner goes through. An introduction of a
 * composed day, or of a lesson started before, has none and is a mode screen of the study route.
 */
export const isIntroductionPlan = (raw: unknown): boolean =>
	isRecord(raw) && Array.isArray(raw.steps);

/** The JSON a session is created with. */
export function planJson(plan: Partial<StudyPlan>): { schema_version: 1; [key: string]: unknown } {
	return {
		schema_version: 1,
		itemIds: plan.itemIds ?? [],
		skillId: plan.skillId ?? null,
		target: plan.target ?? null,
		difficulty: plan.difficulty ?? 'auto',
		hints: plan.hints ?? {},
		tutored: plan.tutored ?? [],
		rest: plan.rest ?? [],
		expertise: plan.expertise ?? null,
		composed: plan.composed ?? false,
		parent: plan.parent ?? null,
		...(plan.relearning
			? {
					relearning: true,
					avoid: plan.avoid ?? [],
					...(plan.checkSession ? { checkSession: plan.checkSession } : {})
				}
			: {}),
		...(plan.lesson ? { lesson: plan.lesson } : {}),
		...(plan.testOut ? { testOut: plan.testOut } : {}),
		...(plan.hub ? { hub: true } : {})
	};
}

/** The plan of the session that starts the given segment, with the segments after it as its rest. */
export function planOfSegment(
	segment: Segment,
	rest: Segment[],
	count: number
): Partial<StudyPlan> {
	return {
		itemIds: segment.mode === 'check' ? segment.itemIds : [],
		skillId: segment.skillId,
		target: segment.mode === 'practice' ? count : null,
		expertise: segment.expertise,
		rest,
		composed: true,
		...(segment.relearning
			? {
					relearning: true,
					avoid: segment.avoid ?? [],
					...(segment.checkSession ? { checkSession: segment.checkSession } : {})
				}
			: {})
	};
}

/** A check that failed: incorrect, partial, or skipped (which is incorrect). */
const failed = (outcome: string) => outcome === 'incorrect' || outcome === 'partial';

/**
 * A check that may still fail: failed, or not decided yet (an AI or self-assessed verdict still
 * pending when the check segment ends). Relearning is planned for both; whether it is still needed
 * is asked again when a relearning task is chosen (`relearningNeeded`).
 */
const mayHaveFailed = (outcome: string) => failed(outcome) || outcome === 'pending';

/**
 * Relearning after the checks of a composed day (policy `relearning.max_tasks`; docs/03,
 * research review S1): every skill with a failed check, or a check still pending, gets one
 * practice segment of at most that many tasks, which ends at the first correct answer and never
 * serves the checked item. The segments follow the check segment in the order the skills failed,
 * so the checks themselves stay interleaved. Zero tasks (policy version 1) gives none.
 */
export function relearningSegments(
	attempts: readonly { itemId: string; skillId: string | null; outcome: string }[],
	maxTasks: number,
	checkSession?: string
): Segment[] {
	if (!(maxTasks > 0)) return [];
	const bySkill = new Map<string, string[]>();
	for (const attempt of attempts) {
		if (attempt.skillId === null || !mayHaveFailed(attempt.outcome)) continue;
		bySkill.set(attempt.skillId, [...(bySkill.get(attempt.skillId) ?? []), attempt.itemId]);
	}
	return [...bySkill.entries()].map(([skillId, avoid]) => ({
		mode: 'practice',
		skillId,
		itemIds: [],
		count: Math.floor(maxTasks),
		expertise: null,
		relearning: true,
		avoid,
		...(checkSession ? { checkSession } : {})
	}));
}

/**
 * Whether relearning on a skill is still needed when its next task is chosen: one of its checks
 * (`avoid`, the items of the check session) failed or is still pending. A skill whose checks have
 * all been decided meanwhile without a failure (correct, or inconclusive) is dropped. No verdict
 * found keeps it, as for a plan stored before the check session was kept.
 */
export function relearningNeeded(
	avoid: readonly string[],
	checkAttempts: readonly { itemId: string; outcome: string }[]
): boolean {
	const own = checkAttempts.filter((attempt) => avoid.includes(attempt.itemId));
	return own.length === 0 || own.some((attempt) => mayHaveFailed(attempt.outcome));
}

/** Relearning is over: a correct answer came, or the limit is reached. */
export const relearningDone = (
	plan: Pick<StudyPlan, 'itemIds' | 'target'>,
	attempts: readonly { itemId: string; outcome: string }[]
): boolean =>
	attempts.some(
		(attempt) => plan.itemIds.includes(attempt.itemId) && attempt.outcome === 'correct'
	) || plan.itemIds.length >= (plan.target ?? 0);

/**
 * Cuts the tasks of a composed plan into sessions of one mode each: the checks, then each
 * introduction and the practice after it, in the order the composer gave. A check task whose
 * skill has no item to draw is left out. Consecutive practice tasks of one skill become one
 * segment with their count.
 */
export function segmentsOf(
	tasks: readonly PlanTask[],
	checkItemFor: (skillId: string) => string | null
): Segment[] {
	const segments: Segment[] = [];
	for (const task of tasks) {
		const last = segments[segments.length - 1];
		if (task.kind === 'check') {
			const itemId = checkItemFor(task.skillId);
			if (itemId === null) continue;
			if (last?.mode === 'check') last.itemIds.push(itemId);
			else
				segments.push({
					mode: 'check',
					skillId: null,
					itemIds: [itemId],
					count: 0,
					expertise: null
				});
		} else if (task.kind === 'introduce') {
			segments.push({
				mode: 'introduce',
				skillId: task.skillId,
				itemIds: [],
				count: 0,
				expertise: task.expertise ?? null
			});
		} else if (last?.mode === 'practice' && last.skillId === task.skillId) {
			last.count += 1;
		} else {
			segments.push({
				mode: 'practice',
				skillId: task.skillId,
				itemIds: [],
				count: 1,
				expertise: null
			});
		}
	}
	return segments;
}

/**
 * The proofs of a composed day: the check tasks whose skill has no task for the player but has a
 * proof, which is answered on its own screen (`/courses/[id]/study/proof`). One proof per skill,
 * in the order of the plan.
 */
export function proofChecksOf(
	tasks: readonly PlanTask[],
	checkItemFor: (skillId: string) => string | null,
	proofItemFor: (skillId: string) => string | null
): string[] {
	const proofs: string[] = [];
	for (const task of tasks) {
		if (task.kind !== 'check' || checkItemFor(task.skillId) !== null) continue;
		const itemId = proofItemFor(task.skillId);
		if (itemId !== null && !proofs.includes(itemId)) proofs.push(itemId);
	}
	return proofs;
}

/** The path of the proof screen: the list of the proofs, or one proof. */
export const proofPath = (courseId: string, itemId?: string): string =>
	itemId === undefined
		? `/courses/${courseId}/study/proof`
		: `/courses/${courseId}/study/proof/${itemId}`;

/** The rung reached for an item, 0 when none. */
export const hintRungIn = (plan: StudyPlan, itemId: string): number => plan.hints[itemId] ?? 0;
