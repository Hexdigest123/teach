import {
	expertiseLevels,
	isUsablePlan,
	planIntroduction,
	skillNodeKey,
	unitNodeKey,
	type AnswerType,
	type ItemSource,
	type TemplatePurpose
} from '@teach/core';
import { buildPools } from '../diagnose/pools.ts';
import type { LessonPlan, TestOutPlan } from './plan.ts';

/*
 * The decisions of the lessons of the lesson path, as pure functions: which tasks a lesson serves,
 * which come back in the next round, when a test-out has failed. The service reads the database
 * and acts on them (`lesson.ts`, `advance.ts`).
 */

/** How many tasks each kind of lesson serves in its first round. */
export const LESSON_TASKS = {
	intro: 3,
	practice: 5,
	check: 4,
	review: 8,
	testOut: 12
} as const;

/** What a round needs to know of an attempt. */
export interface RoundAttempt {
	itemId: string;
	outcome: string;
	revealed: boolean;
}

/**
 * An answer that has to come back: incorrect or partial (a skip is incorrect), or one whose
 * solution was revealed by the hint ladder. A pending verdict counts as not wrong (the round
 * ended before the checker decided, and a lesson does not wait for it), and so does an
 * inconclusive one: the checker could not tell, and asking again would not tell either.
 */
const mustComeBack = (attempt: RoundAttempt): boolean =>
	attempt.outcome === 'incorrect' || attempt.outcome === 'partial' || attempt.revealed;

/**
 * The tasks of a finished round that come back in the next one, in the order the round served
 * them. A task of the plan without an answer (suspended while the round ran) does not come back,
 * nor does one the learner flagged as faulty: a task whose checker is broken could never be
 * answered right, and would hold the lesson for ever.
 */
export function retryItems(
	itemIds: readonly string[],
	attempts: readonly RoundAttempt[],
	flagged: ReadonlySet<string> = new Set()
): string[] {
	const byItem = new Map(attempts.map((attempt) => [attempt.itemId, attempt]));
	return itemIds.filter((id) => {
		const attempt = byItem.get(id);
		return attempt !== undefined && !flagged.has(id) && mustComeBack(attempt);
	});
}

/** What follows a finished round of a lesson. */
export type RoundEnd =
	| { next: 'retry'; itemIds: string[]; round: number }
	/** Every task is correct: the lesson is passed; `record` unless it was a replay. */
	| { next: 'pass'; record: boolean };

/**
 * After a round: the tasks still wrong come back as the next round, until none is; a task the
 * learner flagged drops out. An introduction (round 0) has no tasks of its own and is followed by
 * its first round elsewhere.
 */
export function afterRound(
	lesson: Pick<LessonPlan, 'round' | 'replay'>,
	itemIds: readonly string[],
	attempts: readonly RoundAttempt[],
	flagged: ReadonlySet<string> = new Set()
): RoundEnd {
	const again = retryItems(itemIds, attempts, flagged);
	if (again.length > 0) return { next: 'retry', itemIds: again, round: lesson.round + 1 };
	return { next: 'pass', record: !lesson.replay };
}

/** The mistakes of a test-out so far: incorrect or partial answers, skips included. */
export const testOutMistakes = (attempts: readonly Pick<RoundAttempt, 'outcome'>[]): number =>
	attempts.filter((attempt) => attempt.outcome === 'incorrect' || attempt.outcome === 'partial')
		.length;

/** A test-out has failed once it has more mistakes than it allows: it ends there. */
export const testOutFailed = (
	testOut: Pick<TestOutPlan, 'maxMistakes'>,
	attempts: readonly Pick<RoundAttempt, 'outcome'>[]
): boolean => testOutMistakes(attempts) > testOut.maxMistakes;

/** An item a lesson may serve. */
export interface LessonCandidate {
	itemId: string;
	skillId: string;
	purpose: TemplatePurpose;
	heldout: boolean;
	source: string;
	/** What the introduction of a skill needs to plan its steps; absent counts as none. */
	answerType?: string;
	templateId?: string;
	workedSteps?: number;
	hasSolution?: boolean;
}

/**
 * Whether the introduction of a skill has its material: its plan has a step the learner answers
 * (`isUsablePlan`) at some expertise level. The levels differ: a novice reads a worked example
 * before the completion step cut from another, an intermediate learner gets the faded one at
 * once, an advanced one a task. Held-out items are never in it.
 */
export function introductionReady(
	skillId: string,
	candidates: readonly LessonCandidate[]
): boolean {
	const uses = candidates
		.filter((entry) => entry.skillId === skillId && !entry.heldout)
		.map((entry) => ({
			itemId: entry.itemId,
			skillId: entry.skillId,
			purpose: entry.purpose,
			source: entry.source as ItemSource,
			answerType: (entry.answerType ?? 'choice') as AnswerType,
			expectedSeconds: null,
			hasSolution: entry.hasSolution === true,
			templateId: entry.templateId ?? entry.itemId,
			workedSteps: entry.workedSteps ?? 0
		}));
	const pool = buildPools(uses, new Set()).introductions.get(skillId);
	return (
		pool !== undefined &&
		expertiseLevels.some((level) => isUsablePlan(planIntroduction(level, pool)))
	);
}

/**
 * Whether an item may be served in a lesson: never one held out for a mock exam, and an old exam
 * task only as a check (as the check pool and practice keep them).
 */
export const servable = (candidate: LessonCandidate): boolean =>
	!candidate.heldout && (candidate.purpose === 'check' || candidate.source !== 'exam');

/**
 * The candidates in the order a lesson takes them: by the purposes asked for, in that order,
 * then (with `rest`) any other purpose; within a purpose the ones the learner has not seen first,
 * then the ones seen longest ago, then the order given. Without `rest`, other purposes are left
 * out.
 */
export function rankItems(
	candidates: readonly LessonCandidate[],
	purposes: readonly TemplatePurpose[],
	seen: ReadonlyMap<string, number>,
	rest = true
): LessonCandidate[] {
	const rank = (purpose: TemplatePurpose) => {
		const index = purposes.indexOf(purpose);
		return index >= 0 ? index : purposes.length;
	};
	return candidates
		.map((candidate, index) => ({ candidate, index }))
		.filter(({ candidate }) => rest || purposes.includes(candidate.purpose))
		.sort(
			(a, b) =>
				rank(a.candidate.purpose) - rank(b.candidate.purpose) ||
				(seen.get(a.candidate.itemId) ?? -Infinity) - (seen.get(b.candidate.itemId) ?? -Infinity) ||
				a.index - b.index
		)
		.map(({ candidate }) => candidate);
}

/** The purposes each lesson draws from, in order, and whether any other purpose may follow. */
const lessonPurposes: Record<
	'intro' | 'practice' | 'check',
	{ purposes: TemplatePurpose[]; rest: boolean }
> = {
	intro: { purposes: ['probe', 'worked_example', 'practice'], rest: true },
	practice: { purposes: ['practice'], rest: true },
	check: { purposes: ['check', 'practice'], rest: false }
};

/**
 * The tasks of the first round of a lesson on one skill, fixed when it starts: an introduction
 * takes probes, worked examples and practice items, then anything; a practice lesson practice
 * items, then anything; a check lesson check items, then practice items.
 */
export function skillLessonItems(
	kind: 'intro' | 'practice' | 'check',
	skillId: string,
	candidates: readonly LessonCandidate[],
	seen: ReadonlyMap<string, number>
): string[] {
	const { purposes, rest } = lessonPurposes[kind];
	const own = candidates.filter((entry) => entry.skillId === skillId && servable(entry));
	return rankItems(own, purposes, seen, rest)
		.slice(0, LESSON_TASKS[kind])
		.map((entry) => entry.itemId);
}

/**
 * Up to `max` items across groups (one group per skill, each in the order to take it): one of
 * each group in turn, round after round. With more groups than `max`, one item each of `max`
 * groups spread evenly over them, so that a long stretch of skills is sampled from end to end.
 */
export function spreadAcross(groups: readonly (readonly string[])[], max: number): string[] {
	const filled = groups.filter((group) => group.length > 0);
	if (max <= 0 || filled.length === 0) return [];
	if (filled.length >= max) {
		return Array.from({ length: max }, (_, i) => filled[Math.floor((i * filled.length) / max)][0]);
	}
	const picked: string[] = [];
	for (let round = 0; picked.length < max; round++) {
		let any = false;
		for (const group of filled) {
			if (round >= group.length) continue;
			any = true;
			if (!picked.includes(group[round])) picked.push(group[round]);
			if (picked.length === max) break;
		}
		if (!any) break;
	}
	return picked;
}

/**
 * The tasks of the first round of a check lesson: check items, then practice items; a skill with
 * neither falls back to what its introduction would take, rather than leave the path stuck.
 */
export function checkLessonItems(
	skillId: string,
	candidates: readonly LessonCandidate[],
	seen: ReadonlyMap<string, number>
): string[] {
	const items = skillLessonItems('check', skillId, candidates, seen);
	return items.length > 0
		? items
		: skillLessonItems('intro', skillId, candidates, seen).slice(0, LESSON_TASKS.check);
}

/** The items a check-mode round over several skills takes per skill: checks, then practice items. */
export function checkGroups(
	skillIds: readonly string[],
	candidates: readonly LessonCandidate[],
	seen: ReadonlyMap<string, number>
): string[][] {
	return skillIds.map((skillId) =>
		rankItems(
			candidates.filter((entry) => entry.skillId === skillId && servable(entry)),
			['check', 'practice'],
			seen,
			false
		).map((entry) => entry.itemId)
	);
}

/**
 * The items a review or a test-out takes per skill: checks, then practice items, and for a skill
 * with neither what its check lesson falls back to, as the check node does.
 */
export function reviewGroups(
	skillIds: readonly string[],
	candidates: readonly LessonCandidate[],
	seen: ReadonlyMap<string, number>
): string[][] {
	return checkGroups(skillIds, candidates, seen).map((group, index) =>
		group.length > 0 ? group : checkLessonItems(skillIds[index], candidates, seen)
	);
}

/**
 * The keys of the lesson nodes of the units whose first round would serve at least one task, by
 * the same choice of tasks the lessons make (`skillLessonItems`, `checkLessonItems`,
 * `reviewGroups`): what `buildPath` takes as ready. An introduction is also ready when its own
 * steps have their material (`introductionReady`), without a task for a round. The others are
 * in preparation.
 */
export function readyNodeKeys(
	units: readonly { id: string; skillIds: readonly string[] }[],
	candidates: readonly LessonCandidate[]
): Set<string> {
	const seen = new Map<string, number>();
	const bySkill = new Map<string, LessonCandidate[]>();
	for (const candidate of candidates) {
		const list = bySkill.get(candidate.skillId) ?? [];
		list.push(candidate);
		bySkill.set(candidate.skillId, list);
	}
	const ready = new Set<string>();
	for (const unit of units) {
		for (const skillId of unit.skillIds) {
			const own = bySkill.get(skillId) ?? [];
			if (
				skillLessonItems('intro', skillId, own, seen).length > 0 ||
				introductionReady(skillId, own)
			) {
				ready.add(skillNodeKey(skillId, 'intro'));
			}
			if (skillLessonItems('practice', skillId, own, seen).length > 0) {
				ready.add(skillNodeKey(skillId, 'practice-1'));
				ready.add(skillNodeKey(skillId, 'practice-2'));
			}
			if (checkLessonItems(skillId, own, seen).length > 0) {
				ready.add(skillNodeKey(skillId, 'check'));
			}
		}
		const own = unit.skillIds.flatMap((skillId) => bySkill.get(skillId) ?? []);
		if (reviewGroups(unit.skillIds, own, seen).some((group) => group.length > 0)) {
			ready.add(unitNodeKey(unit.id, 'review'));
		}
	}
	return ready;
}

/** What the review needs of the learner's state of a skill. */
export interface ReviewState {
	skillId: string;
	dueAt: Date | null;
	fragile: boolean;
	stability: number | null;
}

/**
 * The skills of a unit in the order its review asks about them: those due by `now` (the longest
 * due first), then the weak ones (fragile, then the least stable), then the rest in unit order.
 */
export function reviewOrder(
	skillIds: readonly string[],
	states: readonly ReviewState[],
	now: number
): string[] {
	const byId = new Map(states.map((state) => [state.skillId, state]));
	const keyOf = (skillId: string, index: number) => {
		const state = byId.get(skillId);
		const due = state?.dueAt != null && state.dueAt.getTime() <= now;
		return {
			skillId,
			index,
			due,
			dueAt: state?.dueAt?.getTime() ?? 0,
			fragile: state?.fragile === true,
			stability: state?.stability ?? 0
		};
	};
	return skillIds
		.map(keyOf)
		.sort(
			(a, b) =>
				Number(b.due) - Number(a.due) ||
				(a.due && b.due ? a.dueAt - b.dueAt : 0) ||
				Number(b.fragile) - Number(a.fragile) ||
				a.stability - b.stability ||
				a.index - b.index
		)
		.map((entry) => entry.skillId);
}
