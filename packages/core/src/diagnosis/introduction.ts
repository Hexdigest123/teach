import type { ExpertiseLevel } from '../status/types';

/**
 * The steps of an introduction. Which of them a skill gets depends on the expertise level:
 *
 * - novice: a prediction question, two worked examples with different surface features, one
 *   completion task (the last steps are missing);
 * - intermediate: a prediction question, one faded example (several steps missing);
 * - advanced: the task first, the worked example only after the attempt.
 *
 * After the introduction come one to three practice tasks on the skill alone; those belong to
 * practice mode and are not a step here.
 */
export const introStepKinds = ['predict', 'example', 'completion', 'faded', 'task'] as const;
export type IntroStepKind = (typeof introStepKinds)[number];

/** Steps that the learner answers; the others are read. */
export const answeredStepKinds: readonly IntroStepKind[] = [
	'predict',
	'completion',
	'faded',
	'task'
];

export interface IntroStep {
	kind: IntroStepKind;
	itemId: string;
}

/** Candidate items per kind of step, best first (unseen before seen). */
export interface IntroPools {
	/** Probes of the skill: the question asked before anything is explained. */
	predict: readonly string[];
	/** Worked examples: a task with its solution. */
	example: readonly string[];
	/** Tasks in which the last steps are missing: worked examples of the gaps and steps kinds. */
	completion: readonly string[];
	/** Practice tasks of the skill, answered like any task. */
	task: readonly string[];
}

const recipes: Record<ExpertiseLevel, readonly IntroStepKind[]> = {
	novice: ['predict', 'example', 'example', 'completion'],
	intermediate: ['predict', 'faded'],
	advanced: ['task', 'example']
};

/** Where each kind of step takes its item from, in order of preference. */
const sources: Record<IntroStepKind, readonly (keyof IntroPools)[]> = {
	predict: ['predict'],
	example: ['example'],
	completion: ['completion', 'task'],
	faded: ['completion', 'task'],
	task: ['task', 'completion']
};

/**
 * The steps of the introduction of one skill. A step with no item to fill it is left out, an
 * item is never used twice, and nothing is invented: with no material at all the plan is empty
 * and the screen says so. The result is the same for the same input.
 */
export function planIntroduction(level: ExpertiseLevel, pools: IntroPools): IntroStep[] {
	const used = new Set<string>();
	const steps: IntroStep[] = [];
	for (const kind of recipes[level]) {
		let found: string | undefined;
		for (const source of sources[kind]) {
			found = pools[source].find((id) => !used.has(id));
			if (found !== undefined) break;
		}
		if (found === undefined) continue;
		used.add(found);
		steps.push({ kind, itemId: found });
	}
	return steps;
}

/** A plan needs at least one step the learner answers, so that the skill counts as started. */
export const isUsablePlan = (steps: readonly IntroStep[]): boolean =>
	steps.some((step) => answeredStepKinds.includes(step.kind));
