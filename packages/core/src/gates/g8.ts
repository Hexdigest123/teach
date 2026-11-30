import { finish } from './kit';
import type { DuplicateCandidate, GateFailure, GateResult, GateTemplate } from './types';

/** From this overlap of the words of two prompts on, they are the same task with other numbers. */
export const DUPLICATE_SIMILARITY = 0.8;

/** The prompt reduced to its words: numbers, placeholders and markup are gone. */
export function promptWords(prompt: string): Set<string> {
	return new Set(
		prompt
			.toLowerCase()
			.replace(/\{\{\s*\w+\s*\}\}/g, ' ')
			.replace(/\$[^$]*\$/g, ' ')
			.replace(/[^\p{L}\s]/gu, ' ')
			.split(/\s+/)
			.filter((word) => word.length >= 3)
	);
}

export function similarity(a: string, b: string): number {
	const x = promptWords(a);
	const y = promptWords(b);
	if (x.size === 0 && y.size === 0) return a.trim() === b.trim() ? 1 : 0;
	let shared = 0;
	for (const word of x) if (y.has(word)) shared += 1;
	return shared / (x.size + y.size - shared);
}

const squashCode = (code: string | null): string =>
	(code ?? '').replace(/#.*$/gm, '').replace(/\s+/g, '');

/**
 * G8 Duplicates (a warning): another template of the skill that asks the same thing, by the
 * words of the prompt or by an identical solver. The skill's other templates come from the caller.
 */
export function runDuplicates(
	template: GateTemplate,
	others: readonly DuplicateCandidate[]
): GateResult {
	const failures: GateFailure[] = [];
	const solver = squashCode(template.solverCode);
	for (const other of others) {
		if (other.answerType !== template.answerType) continue;
		const overlap = similarity(template.promptTemplateMd, other.promptTemplateMd);
		const sameSolver = solver !== '' && solver === squashCode(other.solverCode);
		if (overlap >= DUPLICATE_SIMILARITY || sameSolver)
			failures.push({
				code: 'near_duplicate',
				message: 'Another template of the skill asks the same thing.',
				evidence: {
					template_id: other.id,
					similarity: Math.round(overlap * 100) / 100,
					same_solver: sameSolver
				}
			});
	}
	const result = finish('G8', failures, { compared: others.length });
	if (failures.length > 0) result.status = 'warning';
	return result;
}
