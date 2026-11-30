import type { PlanTask } from '@teach/core';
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
}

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
	/** The segments that follow when this one is done. */
	rest: Segment[];
	expertise: Segment['expertise'];
	composed: boolean;
	/** The session of the same day this one follows, when it is the next segment of a composed plan. */
	parent: string | null;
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
		expertise: expertiseOf(value.expertise)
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
		rest: Array.isArray(plan.rest)
			? plan.rest.flatMap((entry) => {
					const segment = segmentOf(entry);
					return segment ? [segment] : [];
				})
			: [],
		expertise: expertiseOf(plan.expertise),
		composed: plan.composed === true,
		parent: typeof plan.parent === 'string' ? plan.parent : null
	};
}

/** The JSON a session is created with. */
export function planJson(plan: Partial<StudyPlan>): { schema_version: 1; [key: string]: unknown } {
	return {
		schema_version: 1,
		itemIds: plan.itemIds ?? [],
		skillId: plan.skillId ?? null,
		target: plan.target ?? null,
		difficulty: plan.difficulty ?? 'auto',
		hints: plan.hints ?? {},
		rest: plan.rest ?? [],
		expertise: plan.expertise ?? null,
		composed: plan.composed ?? false,
		parent: plan.parent ?? null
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
		composed: true
	};
}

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
