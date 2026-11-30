import { createHash } from 'node:crypto';
import type { GateTemplate } from '@teach/core';
import type { ItemTemplate } from '@teach/db';

/** The parts of a template that the gates read, as the gates take them. */
export function toGateTemplate(row: ItemTemplate): GateTemplate {
	return {
		answerType: row.answerType,
		promptTemplateMd: row.promptTemplateMd,
		paramSchema: row.paramSchema,
		generatorCode: row.generatorCode,
		solverCode: row.solverCode,
		checkerSpec: row.checkerSpec,
		distractors: row.distractors,
		expectedSeconds: row.expectedSeconds
	};
}

/**
 * A hash of what the gates ran on, to tell later whether the template is still that. It is the
 * same hash as `author/gates.ts` of the web app makes, so that a report of either is comparable
 * with the template. The lecturer's solution is not in it: it changes only with the template.
 */
export function fingerprint(template: GateTemplate): string {
	return createHash('sha256').update(JSON.stringify(template)).digest('hex').slice(0, 24);
}

export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
