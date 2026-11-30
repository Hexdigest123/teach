import { SUPPLIED_VARIANTS } from '@teach/core';
import { factorySkills, findItemTemplate, variantCounts } from '@teach/db';
import type { FactoryContext } from './context';
import { evaluatePublication } from './coverage';
import { enqueueVariants } from './enqueue';
import { fingerprint, toGateTemplate } from './fingerprint';
import { generateSkillTemplates, skillMaterialHash, type GenerateResult } from './generate';
import { validateTemplate, type ValidationOutcome } from './validate';
import { DEFAULT_VARIANTS, generateVariants, type VariantReport } from './variants';

/** A service that did not answer is not the template's fault: the job fails and the queue tries again. */
export class ServiceNotAnswering extends Error {
	override readonly name = 'ServiceNotAnswering';
}

/**
 * `factory.course`: goes through the approved skills, the heaviest in the exam first, and
 * queues the generation for each; a budget that is reached stops the pipeline in a state
 * that a later run resumes, because what was made stays and only what is missing is planned.
 * It also queues variants for approved check templates that are short of them.
 */
export async function runFactoryCourse(
	ctx: FactoryContext
): Promise<{ skills: number; variantJobs: number }> {
	const skills = await factorySkills(ctx.db, ctx.courseId);
	let done = 0;
	for (const skill of skills) {
		const materialHash = await skillMaterialHash(ctx, skill.id);
		if (materialHash !== undefined)
			await ctx.enqueue(
				'factory.generate-skill',
				{ courseId: ctx.courseId, skillId: skill.id, materialHash },
				{ entityId: skill.id, courseId: ctx.courseId, userId: ctx.userId }
			);
		done += 1;
		await ctx.progress?.(done, skills.length);
	}
	let variantJobs = 0;
	for (const count of await variantCounts(ctx.db, ctx.courseId)) {
		if (count.items >= SUPPLIED_VARIANTS) continue;
		const row = await findItemTemplate(ctx.db, count.templateId);
		if (row !== undefined) {
			await enqueueVariants(ctx, row, DEFAULT_VARIANTS);
			variantJobs += 1;
		}
	}
	return { skills: skills.length, variantJobs };
}

export function runGenerateSkill(
	ctx: FactoryContext,
	input: { skillId: string }
): Promise<GenerateResult | undefined> {
	return generateSkillTemplates(ctx, input.skillId);
}

/** The job is stale when the template was edited after it was queued: a newer job has its fingerprint. */
async function isStale(ctx: FactoryContext, templateId: string, queued: string): Promise<boolean> {
	const row = await findItemTemplate(ctx.db, templateId);
	return row === undefined || fingerprint(toGateTemplate(row)) !== queued;
}

export async function runValidateTemplate(
	ctx: FactoryContext,
	input: { templateId: string; fingerprint: string }
): Promise<ValidationOutcome | { kind: 'skipped'; reason: 'stale' }> {
	if (await isStale(ctx, input.templateId, input.fingerprint))
		return { kind: 'skipped', reason: 'stale' };
	const outcome = await validateTemplate(ctx, input.templateId);
	if (outcome.kind !== 'skipped' && outcome.report.overall === 'error')
		throw new ServiceNotAnswering(
			'The verifier or the runner did not answer; the gates will run again.'
		);
	return outcome;
}

export async function runVariants(
	ctx: FactoryContext,
	input: { templateId: string; target: number; fingerprint: string }
): Promise<VariantReport | { skipped: 'stale' } | undefined> {
	if (await isStale(ctx, input.templateId, input.fingerprint)) return { skipped: 'stale' };
	const report = await generateVariants(ctx, input.templateId, input.target);
	await evaluatePublication(ctx.db, ctx.courseId);
	return report;
}
