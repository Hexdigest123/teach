import type { TemplatePurpose } from '@teach/core';
import type {
	FactoryChunk,
	FactoryMisconception,
	FactorySkill,
	FactoryTask,
	SkillTemplate
} from '@teach/db';
import { sha256 } from './fingerprint';

/** One template to write: from a source task (which becomes its origin), or from the lecture. */
export interface Unit {
	purpose: TemplatePurpose;
	/** The source task the template is made from; it is the template's origin when `origin` is set. */
	task: FactoryTask | null;
	origin: boolean;
}

/** At most this many templates from source tasks per run; the rest follow in the next run. */
export const MAX_TASK_UNITS = 6;

/**
 * What is still missing for a skill (docs/06 stage 7): one template per source task that has
 * none, a template from the lecture when the skill has no task and no check template, one probe,
 * one practice template when it has none, and one worked example when it has none with
 * structured steps (an example written before steps existed gets one with steps; a skill with two
 * worked examples gets no third, so a model that writes no steps is not asked again and again).
 * The practice template keeps practice and introductions from spending the variants of the
 * checks. What exists is not made again, so adding a document adds templates for its tasks and
 * leaves the rest as it is.
 */
export function planUnits(input: {
	tasks: readonly FactoryTask[];
	templates: readonly SkillTemplate[];
	maxTaskUnits?: number;
}): Unit[] {
	const made = new Set(
		input.templates.flatMap((template) =>
			template.originSourceTaskId === null ? [] : [template.originSourceTaskId]
		)
	);
	const has = (purpose: TemplatePurpose) =>
		input.templates.some((template) => template.purpose === purpose);
	const units: Unit[] = input.tasks
		.filter((task) => !made.has(task.id))
		.slice(0, input.maxTaskUnits ?? MAX_TASK_UNITS)
		.map((task) => ({ purpose: 'check' as const, task, origin: task.solutionMd !== null }));
	if (units.length === 0 && !has('check') && input.tasks.length === 0)
		units.push({ purpose: 'check', task: null, origin: false });
	const example = input.tasks.find((task) => task.solutionMd !== null) ?? input.tasks[0] ?? null;
	if (!has('probe')) units.push({ purpose: 'probe', task: example, origin: false });
	if (!has('practice')) units.push({ purpose: 'practice', task: example, origin: false });
	const examples = input.templates.filter((template) => template.purpose === 'worked_example');
	// A template read without the flag is taken to have steps (the planner of older callers).
	const stepped = examples.some((template) => template.hasWorkedSteps !== false);
	if (!stepped && examples.length < 2)
		units.push({ purpose: 'worked_example', task: example, origin: false });
	return units;
}

/**
 * The hash that keys the generation job of a skill: the skill, its tasks, its lecture material,
 * its misconceptions, the templates that exist and the units the planner would write now.
 * Unchanged material gives the same hash, so the job is skipped; a new task, a changed solution,
 * a new template, or a unit the planner newly asks for (a practice template, a worked example
 * with steps) gives another.
 */
export function materialHash(input: {
	skill: FactorySkill;
	tasks: readonly FactoryTask[];
	chunks: readonly FactoryChunk[];
	misconceptions: readonly FactoryMisconception[];
	templates: readonly SkillTemplate[];
	promptVersion: string;
}): string {
	return sha256(
		JSON.stringify({
			skill: [input.skill.id, input.skill.name, input.skill.descriptionMd, input.skill.targetLevel],
			tasks: input.tasks.map((task) => [
				task.id,
				sha256(task.promptMd),
				sha256(task.solutionMd ?? '')
			]),
			chunks: input.chunks.map((chunk) => [chunk.id, sha256(chunk.contentMd)]),
			misconceptions: input.misconceptions.map((entry) => [entry.id, entry.label]),
			templates: input.templates.map((template) => [template.id, template.purpose]),
			planned: planUnits({ tasks: input.tasks, templates: input.templates }).map((unit) => [
				unit.purpose,
				unit.task?.id ?? null
			]),
			promptVersion: input.promptVersion
		})
	);
}
