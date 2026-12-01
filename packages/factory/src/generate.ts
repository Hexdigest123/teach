import type { TemplatePurpose } from '@teach/core';
import {
	createItemTemplate,
	factoryChunks,
	factoryMisconceptions,
	factorySkills,
	factoryTasks,
	findSkill,
	skillTemplates,
	type FactoryChunk,
	type FactoryMisconception,
	type FactorySkill,
	type Executor,
	type FactoryTask,
	type ItemTemplate
} from '@teach/db';
import { factoryOrigin, factoryTemplate, untrusted } from '@teach/prompts';
import { modelContext, type FactoryContext } from './context';
import { fingerprint, toGateTemplate } from './fingerprint';
import { ask } from './model';
import { materialHash, planUnits, type Unit } from './plan';
import { readTemplateOutput, type DraftTemplate } from './template-output';

/** The lecture text that goes into a prompt: enough to write from, not the whole course. */
const MAX_CHUNK_CHARS = 6000;

function lectureText(chunks: readonly FactoryChunk[]): string {
	let text = '';
	for (const chunk of chunks) {
		const next = `[${chunk.kind}]\n${chunk.contentMd}\n\n`;
		if (text.length + next.length > MAX_CHUNK_CHARS) break;
		text += next;
	}
	return text.trim();
}

/** The user message of `factory.template`. Everything that came from an upload is in a data section. */
export function templateMessage(input: {
	locale: 'de' | 'en';
	skill: FactorySkill;
	unit: Unit;
	chunks: readonly FactoryChunk[];
	misconceptions: readonly FactoryMisconception[];
	existing: readonly { purpose: string; promptTemplateMd: string }[];
}): string {
	const { skill, unit } = input;
	const parts = [
		`Purpose: ${unit.purpose}.`,
		`Language of the course: ${input.locale === 'de' ? 'German (de)' : 'English (en)'}. Write the task, the hints and the solution in it.`,
		`Skill: ${skill.name} (${skill.kind}, target level ${skill.targetLevel}).`,
		untrusted('skill', skill.descriptionMd === '' ? skill.name : skill.descriptionMd),
		unit.task === null
			? 'There is no source task: write the template from the lecture material.'
			: `Source task of the course${unit.origin ? ", with the lecturer's solution" : ''}:`,
		...(unit.task === null
			? []
			: [
					untrusted(
						'task',
						[unit.task.contextMd, unit.task.promptMd]
							.filter((t) => t !== null && t !== '')
							.join('\n\n')
					)
				]),
		...(unit.task !== null && unit.origin && unit.task.solutionMd !== null
			? [untrusted('lecturer-solution', unit.task.solutionMd)]
			: []),
		untrusted('lecture', lectureText(input.chunks) || '(no lecture material for this skill)'),
		untrusted(
			'misconceptions',
			input.misconceptions.length === 0
				? '(none)'
				: input.misconceptions
						.map(
							(m) => `${m.id}: ${m.label}${m.descriptionMd === '' ? '' : ` - ${m.descriptionMd}`}`
						)
						.join('\n')
		)
	];
	if (input.existing.length > 0)
		parts.push(
			'Templates of this skill that exist already; write something different:',
			untrusted(
				'existing',
				input.existing.map((e) => `[${e.purpose}] ${e.promptTemplateMd}`).join('\n')
			)
		);
	return parts.join('\n\n');
}

export interface GenerateResult {
	skillId: string;
	created: {
		templateId: string;
		purpose: TemplatePurpose;
		taskId: string | null;
		origin: boolean;
	}[];
	skipped: { purpose: TemplatePurpose; taskId: string | null; reason: string }[];
	/** Wrong-answer solvers that named a misconception that is not in the catalogue. */
	droppedDistractors: number;
}

interface Material {
	skill: FactorySkill;
	tasks: FactoryTask[];
	chunks: FactoryChunk[];
	misconceptions: FactoryMisconception[];
}

/** The database or a transaction, so that a mapping can hash what it is about to commit. */
type MaterialSource = { db: Executor; courseId: string };

async function loadMaterial(ctx: MaterialSource, skillId: string): Promise<Material | undefined> {
	const skill = (await factorySkills(ctx.db, ctx.courseId)).find((s) => s.id === skillId);
	if (skill === undefined) return undefined;
	const [tasks, chunks, misconceptions] = await Promise.all([
		factoryTasks(ctx.db, skill.id),
		factoryChunks(ctx.db, ctx.courseId, skill.chunkIds),
		factoryMisconceptions(ctx.db, skill.id)
	]);
	return { skill, tasks, chunks, misconceptions };
}

/** The hash of the material of a skill and the templates it has: the input hash of its generation job. */
export async function skillMaterialHash(
	ctx: MaterialSource,
	skillId: string
): Promise<string | undefined> {
	const material = await loadMaterial(ctx, skillId);
	if (material === undefined) return undefined;
	return materialHash({
		...material,
		templates: await skillTemplates(ctx.db, skillId),
		promptVersion: `${factoryTemplate.id}@${factoryTemplate.version}`
	});
}

/** What the lecturer's solution says, as Python (`origin()`), asked of the validator slot, which is not the author. */
async function extractOrigin(
	ctx: FactoryContext,
	unit: Unit,
	draft: DraftTemplate,
	skillId: string
): Promise<{ code: string; unavailable?: string }> {
	const task = unit.task;
	if (task === null || task.solutionMd === null) return { code: '', unavailable: 'no solution' };
	const declared = Object.entries(
		(draft.paramSchema as { params?: Record<string, { type: string }> }).params ?? {}
	)
		.map(([name, { type }]) => `${name}: ${type}`)
		.join('\n');
	const { value } = await ask(ctx.gateway, {
		prompt: factoryOrigin,
		role: 'validator',
		context: modelContext(ctx, 'skill', skillId),
		messages: [
			{
				role: 'user',
				content: [
					`Answer type of the template: ${draft.answerType}.`,
					'Declared parameters:',
					untrusted('parameters', declared),
					untrusted(
						'task',
						[task.contextMd, task.promptMd].filter((t) => t !== null && t !== '').join('\n\n')
					),
					untrusted('lecturer-solution', task.solutionMd)
				].join('\n\n')
			}
		]
	});
	return value.can_extract && value.code.trim() !== ''
		? { code: value.code }
		: { code: '', unavailable: 'the solution states no final answer or the task no parameters' };
}

/**
 * Writes the missing templates of one skill (docs/06 stage 7), as drafts: a model drafts, the
 * gates filter, a person approves. A model that cannot be asked ends the run with its
 * `ModelFailure`, which the job turns into a retry or a stop at the budget; what was made stays,
 * and the next run plans only what is still missing. Each new template gets a validation job.
 */
export async function generateSkillTemplates(
	ctx: FactoryContext,
	skillId: string
): Promise<GenerateResult | undefined> {
	const material = await loadMaterial(ctx, skillId);
	if (material === undefined) return undefined;
	const { skill, chunks, misconceptions } = material;
	const existing = await skillTemplates(ctx.db, skill.id);
	const units = planUnits({ tasks: material.tasks, templates: existing });
	const result: GenerateResult = { skillId, created: [], skipped: [], droppedDistractors: 0 };
	// Every unit sees the templates the skill had before this run. The units are asked at once,
	// so that their calls share a batch, which also means they do not see each other's drafts;
	// they differ by purpose and by source task, which keeps them apart.
	const written: { purpose: string; promptTemplateMd: string }[] = existing.map((t) => ({
		purpose: t.purpose,
		promptTemplateMd: t.promptTemplateMd
	}));

	let answeredUnits = 0;
	const drafted = await Promise.all(
		units.map(async (unit) => {
			const answered = await ask(ctx.gateway, {
				prompt: factoryTemplate,
				role: 'author',
				context: modelContext(ctx, 'skill', skill.id),
				messages: [
					{
						role: 'user',
						content: templateMessage({
							locale: ctx.locale,
							skill,
							unit,
							chunks,
							misconceptions,
							existing: written
						})
					}
				]
			});
			const read = readTemplateOutput(answered.value, {
				skillLevel: skill.targetLevel,
				misconceptions,
				skillKind: skill.kind
			});
			const origin =
				read.ok && unit.origin ? await extractOrigin(ctx, unit, read.draft, skill.id) : null;
			answeredUnits += 1;
			await ctx.progress?.(answeredUnits, units.length);
			return { unit, model: answered.model, read, origin };
		})
	);

	// The templates are written in the order of the plan, whatever order the answers came in.
	for (const { unit, model, read, origin } of drafted) {
		const taskId = unit.task?.id ?? null;
		if (!read.ok) {
			result.skipped.push({ purpose: unit.purpose, taskId, reason: read.reason });
			continue;
		}
		const { draft } = read;
		result.droppedDistractors += draft.droppedDistractors;
		const row: ItemTemplate = await createItemTemplate(ctx.db, {
			courseId: ctx.courseId,
			answerType: draft.answerType,
			purpose: unit.purpose,
			targetLevel: draft.targetLevel,
			promptTemplateMd: draft.promptTemplateMd,
			paramSchema: draft.paramSchema,
			generatorCode: draft.generatorCode,
			solverCode: draft.solverCode,
			...(draft.checkerSpec === null ? {} : { checkerSpec: draft.checkerSpec }),
			distractors: draft.distractors,
			...(draft.hints === null ? {} : { hints: draft.hints }),
			solutionTemplateMd: draft.solutionTemplateMd,
			...(draft.workedSteps === null ? {} : { workedSteps: draft.workedSteps }),
			taskKind: draft.taskKind,
			expectedSeconds: draft.expectedSeconds,
			...(unit.origin && unit.task !== null ? { originSourceTaskId: unit.task.id } : {}),
			...(origin === null
				? {}
				: {
						originExtract: {
							schema_version: 1,
							code: origin.code,
							solution_text: unit.task?.solutionMd ?? '',
							...(origin.unavailable === undefined ? {} : { unavailable: origin.unavailable })
						}
					}),
			status: 'draft',
			createdBy: 'model',
			model,
			promptVersion: `${factoryTemplate.id}@${factoryTemplate.version}`,
			skills: [{ skillId: skill.id, role: 'primary' }]
		});
		result.created.push({
			templateId: row.id,
			purpose: unit.purpose,
			taskId,
			origin: origin !== null && origin.code !== ''
		});
		await ctx.enqueue(
			'factory.validate-template',
			{ courseId: ctx.courseId, templateId: row.id, fingerprint: fingerprint(toGateTemplate(row)) },
			{ entityId: row.id, courseId: ctx.courseId, userId: ctx.userId }
		);
	}
	return result;
}

export { findSkill };
