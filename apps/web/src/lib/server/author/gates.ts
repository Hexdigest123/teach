import { createHash } from 'node:crypto';
import {
	runGates,
	statusAfterRun,
	type CheckerSpec,
	type GateTemplate,
	type ValidationReport
} from '@teach/core';
import { findItemTemplate, saveValidationReport, type ItemTemplate } from '@teach/db';
import type { AuthorDeps } from './access.ts';

/** The parts of a template that the gates read, as the gates take them. */
export function toGateTemplate(row: ItemTemplate): GateTemplate {
	return {
		answerType: row.answerType,
		promptTemplateMd: row.promptTemplateMd,
		paramSchema: row.paramSchema,
		generatorCode: row.generatorCode,
		solverCode: row.solverCode,
		checkerSpec: row.checkerSpec as CheckerSpec | null,
		distractors: row.distractors,
		expectedSeconds: row.expectedSeconds
	};
}

/** A hash of what the gates ran on, to tell later whether the template is still that. */
export function fingerprint(template: GateTemplate): string {
	return createHash('sha256').update(JSON.stringify(template)).digest('hex').slice(0, 24);
}

export type RunOutcome =
	| { kind: 'stored'; report: ValidationReport; status: 'validated' | 'rejected' | null }
	| { kind: 'stale'; report: ValidationReport }
	| { kind: 'not_found' };

/**
 * Runs G1, G2, G4 and G5 on a template of the course and stores the report. The status becomes
 * `validated` when every gate passed and `rejected` when one failed; a service that did not
 * answer leaves the status as it is. A template that was edited while the gates ran keeps its
 * new text and gets no report.
 */
export async function runTemplateGates(
	deps: AuthorDeps,
	courseId: string,
	templateId: string
): Promise<RunOutcome> {
	const row = await findItemTemplate(deps.db, templateId);
	if (row === undefined || row.courseId !== courseId || row.generatorCode === null)
		return { kind: 'not_found' };
	const template = toGateTemplate(row);
	const ports = await deps.gatePorts();
	const report = await runGates(template, ports, {
		fingerprint: fingerprint(template),
		clock: deps.clock ?? (() => Date.now())
	});
	const status = statusAfterRun(report);
	const stored = await saveValidationReport(deps.db, row.id, report, status, row.updatedAt);
	return stored ? { kind: 'stored', report, status } : { kind: 'stale', report };
}
