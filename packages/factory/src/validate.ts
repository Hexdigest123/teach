import {
	runGates,
	statusAfterRun,
	type DuplicateCandidate,
	type OriginExtract,
	type ValidationReport
} from '@teach/core';
import {
	findItemTemplate,
	listTemplateSkills,
	saveValidationReport,
	skillTemplates,
	findSkill,
	type ItemTemplate
} from '@teach/db';
import type { FactoryContext } from './context';
import { fingerprint, toGateTemplate } from './fingerprint';
import { createGateModels } from './models';

/** The statuses from which a run of the gates may set `validated` or `rejected`. */
const VALIDATABLE = new Set(['draft', 'rejected', 'validated']);

/** What the lecturer's solution says, from the column that generation filled. */
export function originOf(row: ItemTemplate): OriginExtract | null {
	const extract = row.originExtract as { code?: unknown; solution_text?: unknown } | null;
	if (extract === null || typeof extract.code !== 'string' || extract.code.trim() === '')
		return null;
	return {
		code: extract.code,
		...(typeof extract.solution_text === 'string' && extract.solution_text !== ''
			? { solutionText: extract.solution_text }
			: {})
	};
}

export type ValidationOutcome =
	| { kind: 'stored'; report: ValidationReport; status: 'validated' | 'rejected' | null }
	| { kind: 'stale'; report: ValidationReport }
	| { kind: 'skipped'; reason: 'not_found' | 'not_validatable' };

/**
 * Runs G1 to G8 on a template and stores the report (docs/06). The status becomes `validated`
 * when every hard gate passed, `rejected` when one failed, and stays when a service did not
 * answer. A template that was edited while the gates ran keeps its text and gets no report; an
 * approved, suspended or retired template is not touched, because a report would not change
 * what a person decided.
 */
export async function validateTemplate(
	ctx: FactoryContext,
	templateId: string
): Promise<ValidationOutcome> {
	const row = await findItemTemplate(ctx.db, templateId);
	if (row === undefined || row.courseId !== ctx.courseId)
		return { kind: 'skipped', reason: 'not_found' };
	if (!VALIDATABLE.has(row.status)) return { kind: 'skipped', reason: 'not_validatable' };

	const links = await listTemplateSkills(ctx.db, row.id);
	const primary = links.find((link) => link.role === 'primary') ?? links[0];
	const skill = primary === undefined ? undefined : await findSkill(ctx.db, primary.skillId);
	const others: DuplicateCandidate[] =
		primary === undefined
			? []
			: (await skillTemplates(ctx.db, primary.skillId))
					.filter((other) => other.id !== row.id && other.status !== 'rejected')
					.map((other) => ({
						id: other.id,
						answerType: other.answerType,
						promptTemplateMd: other.promptTemplateMd,
						solverCode: other.solverCode
					}));

	// The validator slot is a different provider than the author where one is configured; the
	// ports of the caller may already carry a model, which wins (tests bring their own).
	const ports = {
		...ctx.ports,
		models:
			ctx.ports.models ??
			createGateModels(ctx.gateway, {
				userId: ctx.userId,
				courseId: ctx.courseId,
				jobRunId: ctx.jobRunId,
				entityId: row.id
			})
	};
	const template = toGateTemplate(row);
	const origin = originOf(row);
	const report = await runGates(template, ports, {
		fingerprint: fingerprint(template),
		clock: ctx.clock,
		origin,
		others,
		language: ctx.locale,
		...(skill === undefined ? {} : { skillName: skill.name })
	});
	const status = statusAfterRun(report);
	const stored = await saveValidationReport(ctx.db, row.id, report, status, row.updatedAt);
	return stored ? { kind: 'stored', report, status } : { kind: 'stale', report };
}

/** Whether a stored report has warnings: such a template is valid but stays out of bulk approval. */
export function hasWarnings(report: Pick<ValidationReport, 'gates'>): boolean {
	return report.gates.some((gate) => gate.status === 'warning');
}
