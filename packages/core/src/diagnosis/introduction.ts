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
	/**
	 * A faded or completion step cut from a worked example: how many of its last steps are hidden
	 * (backward fading). The learner gives the result, which the item's own checker decides.
	 * Absent when the step is a whole task.
	 */
	hidden?: number;
	/**
	 * The worked example of an advanced learner under `introduction.advanced_example =
	 * 'after_failure'`: shown only when the task before it was not answered correctly.
	 */
	onlyAfterFailure?: boolean;
}

/** Candidate items per kind of step, best first (unseen before seen). */
export interface IntroPools {
	/** Probes of the skill: the question asked before anything is explained. */
	predict: readonly string[];
	/** Worked examples: a task with its solution. */
	example: readonly string[];
	/** Worked examples with at least two steps: the faded and completion steps are cut from them. */
	stepped: readonly string[];
	/** Practice tasks of the skill, answered like any task. */
	task: readonly string[];
	/** The template of each item, so that two examples come from different templates where possible. */
	templateOf?: ReadonlyMap<string, string>;
	/** The number of worked steps of each item of `stepped`. */
	stepCount?: ReadonlyMap<string, number>;
}

/** What the policy decides about an introduction (`policy.introduction`). */
export interface IntroOptions {
	/** `always`: an advanced learner sees the worked example after the task in any case. */
	advancedExample: 'always' | 'after_failure';
}

/** Version 1's behaviour. */
export const defaultIntroOptions: IntroOptions = { advancedExample: 'always' };

const recipes: Record<ExpertiseLevel, readonly IntroStepKind[]> = {
	novice: ['predict', 'example', 'example', 'completion'],
	intermediate: ['predict', 'faded'],
	advanced: ['task', 'example']
};

/**
 * Where each kind of step takes its item from, in order of preference. A faded or completion
 * step is a worked example with its last steps hidden; only where no example has steps is it a
 * whole practice task.
 */
const sources: Record<IntroStepKind, readonly (keyof IntroPools)[]> = {
	predict: ['predict'],
	example: ['example'],
	completion: ['stepped', 'task'],
	faded: ['stepped', 'task'],
	task: ['task']
};

/**
 * How many of the last steps of a worked example are hidden (backward fading: the later steps
 * go first). A completion task misses the last step; a faded example about half of them. At
 * least one step stays visible, and at least one is hidden.
 */
export function hiddenSteps(kind: 'completion' | 'faded', count: number): number {
	if (count < 2) return 0;
	return kind === 'completion' ? 1 : Math.min(count - 1, Math.ceil(count / 2));
}

/**
 * The steps of the introduction of one skill. A step with no item to fill it is left out, an
 * item is never used twice, and nothing is invented: with no material at all the plan is empty
 * and the screen says so. Worked examples, and the examples a faded or completion step is cut
 * from, come from a template not used yet where there is one, so that two examples differ in
 * more than their numbers. The result is the same for the same input.
 */
export function planIntroduction(
	level: ExpertiseLevel,
	pools: IntroPools,
	options: IntroOptions = defaultIntroOptions
): IntroStep[] {
	const used = new Set<string>();
	const usedTemplates = new Set<string>();
	const templateOf = (id: string) => pools.templateOf?.get(id) ?? id;
	const steps: IntroStep[] = [];
	for (const kind of recipes[level]) {
		let found: string | undefined;
		let source: keyof IntroPools | undefined;
		for (const candidate of sources[kind]) {
			const list = pools[candidate] as readonly string[];
			const open = list.filter((id) => !used.has(id));
			found = open.find((id) => !usedTemplates.has(templateOf(id))) ?? open[0];
			source = candidate;
			if (found !== undefined) break;
		}
		if (found === undefined) continue;
		used.add(found);
		const step: IntroStep = { kind, itemId: found };
		if (kind !== 'predict' && kind !== 'task') usedTemplates.add(templateOf(found));
		if ((kind === 'completion' || kind === 'faded') && source === 'stepped') {
			const hidden = hiddenSteps(kind, pools.stepCount?.get(found) ?? 0);
			if (hidden > 0) step.hidden = hidden;
		}
		if (level === 'advanced' && kind === 'example' && options.advancedExample === 'after_failure')
			step.onlyAfterFailure = true;
		steps.push(step);
	}
	return steps;
}

/**
 * The step after `cursor`. A step shown only after a failure is passed over when the last
 * answered step before it was correct; `correct` tells that of an item.
 */
export function nextCursor(
	steps: readonly IntroStep[],
	cursor: number,
	correct: (itemId: string) => boolean
): number {
	let next = cursor + 1;
	while (next < steps.length && steps[next]!.onlyAfterFailure === true) {
		const before = steps
			.slice(0, next)
			.reverse()
			.find((step) => answeredStepKinds.includes(step.kind));
		if (before === undefined || !correct(before.itemId)) break;
		next += 1;
	}
	return next;
}

/** One step of a worked example and the principle (rule, theorem, definition) that justifies it. */
export interface WorkedStep {
	textMd: string;
	principle: string;
}

/** The worked steps stored with an item (`{ schema_version, steps: [{ text_md, principle }] }`). */
export function readWorkedSteps(json: unknown): WorkedStep[] {
	const steps = (json as { steps?: unknown } | null)?.steps;
	if (!Array.isArray(steps)) return [];
	return steps.flatMap((entry: unknown) => {
		const { text_md, principle } = (entry ?? {}) as { text_md?: unknown; principle?: unknown };
		return typeof text_md === 'string' && typeof principle === 'string' && text_md.trim() !== ''
			? [{ textMd: text_md, principle: principle.trim() }]
			: [];
	});
}

/**
 * Self-explanation: the principles a learner chooses from to say why a step of a worked example
 * holds, the distinct principles of the example's steps in a fixed order. None when there are
 * fewer than two, because a question with one possible answer explains nothing.
 */
export function principleChoices(steps: readonly WorkedStep[]): string[] | null {
	const distinct = [...new Set(steps.map((step) => step.principle).filter((p) => p !== ''))].sort(
		(a, b) => (a < b ? -1 : a > b ? 1 : 0)
	);
	return distinct.length < 2 ? null : distinct;
}

/** A plan needs at least one step the learner answers, so that the skill counts as started. */
export const isUsablePlan = (steps: readonly IntroStep[]): boolean =>
	steps.some((step) => answeredStepKinds.includes(step.kind));
