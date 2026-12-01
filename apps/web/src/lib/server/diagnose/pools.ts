import type { IntroPools, IntroStepKind } from '@teach/core';
import type { ItemUse } from '@teach/db';

export interface SkillPools {
	/** Per skill, the items that may be asked as probes, best first. */
	probes: Map<string, string[]>;
	/** Per skill, the pools an introduction draws from. */
	introductions: Map<string, IntroPools>;
}

/** Tasks the learner has not answered come first; the order of the input decides the rest. */
const unseenFirst = (uses: readonly ItemUse[], seen: ReadonlySet<string>): ItemUse[] => [
	...uses.filter((use) => !seen.has(use.itemId)),
	...uses.filter((use) => seen.has(use.itemId))
];

const by = (uses: readonly ItemUse[], skillId: string) =>
	uses.filter((use) => use.skillId === skillId);

/**
 * Where the items of a course may be used.
 *
 * - Proofs are left out of both: they have a screen of their own.
 * - Probes: items of probe templates. Without one, a task of a check template that is not an
 *   old exam task. Exam tasks are never probes.
 * - Introductions: predictions are probes; worked examples are items of worked-example templates
 *   with a solution, unseen first; faded and completion steps are cut from worked examples with
 *   at least two steps; practice tasks are items of practice templates, and until the pipeline
 *   writes such templates, check tasks that are not exam tasks.
 */
export function buildPools(all: readonly ItemUse[], seen: ReadonlySet<string>): SkillPools {
	// A proof is answered on its own screen and judged by a rubric: it is neither a probe nor a step.
	const uses = all.filter((use) => use.answerType !== 'proof');
	const probes = new Map<string, string[]>();
	const introductions = new Map<string, IntroPools>();
	for (const skillId of new Set(uses.map((use) => use.skillId))) {
		const own = by(uses, skillId);
		const notExam = own.filter((use) => use.source !== 'exam');
		const probeTemplates = notExam.filter((use) => use.purpose === 'probe');
		const checks = notExam.filter((use) => use.purpose === 'check');
		const probeList = unseenFirst(probeTemplates.length > 0 ? probeTemplates : checks, seen);
		if (probeList.length > 0)
			probes.set(
				skillId,
				probeList.map((use) => use.itemId)
			);

		const practice = notExam.filter((use) => use.purpose === 'practice');
		const tasks = unseenFirst(practice.length > 0 ? practice : checks, seen);
		const examples = unseenFirst(
			own.filter((use) => use.purpose === 'worked_example' && use.hasSolution),
			seen
		);
		const stepped = examples.filter((use) => use.workedSteps >= 2);
		introductions.set(skillId, {
			predict: unseenFirst(probeTemplates.length > 0 ? probeTemplates : checks, seen).map(
				(use) => use.itemId
			),
			example: examples.map((use) => use.itemId),
			stepped: stepped.map((use) => use.itemId),
			task: tasks.map((use) => use.itemId),
			templateOf: new Map(own.map((use) => [use.itemId, use.templateId])),
			stepCount: new Map(stepped.map((use) => [use.itemId, use.workedSteps]))
		});
	}
	return { probes, introductions };
}

/**
 * The task of the confirmation check of a skill: a check task that is not an old exam task (those
 * are kept for calibration and mock exams) and not a proof, never a probe the learner answered
 * in the diagnosis (the check must ask something new), the first one not seen before, else the
 * first one at all. Held-out items never reach this list (`listItemUses`).
 */
export function confirmationItem(
	uses: readonly ItemUse[],
	skillId: string,
	seen: ReadonlySet<string>,
	probed: ReadonlySet<string>
): string | undefined {
	const checks = by(uses, skillId).filter(
		(use) =>
			use.purpose === 'check' &&
			use.source !== 'exam' &&
			use.answerType !== 'proof' &&
			!probed.has(use.itemId)
	);
	return (checks.find((use) => !seen.has(use.itemId)) ?? checks[0])?.itemId;
}

/** What a step of an introduction asks of the learner. */
export const stepAnswered = (kind: IntroStepKind): boolean => kind !== 'example';
