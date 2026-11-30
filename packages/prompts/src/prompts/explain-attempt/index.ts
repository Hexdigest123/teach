import { z } from 'zod';
import { definePrompt, untrusted, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

/** The most candidates a task may offer; docs/03: a skill has at most five active misconceptions. */
export const MAX_MISCONCEPTION_CANDIDATES = 5;

/** The explanation after a verdict (CHK-6), written by the explainer slot. */
export const explainAttempt = definePrompt({
	id: 'explain.attempt',
	version: 1,
	role: 'explainer',
	fragments: [role, task, untrustedDataRule],
	output: z.object({
		misconceptionId: z.string().nullable(),
		explanationMd: z.string().min(1)
	})
});

export interface MisconceptionCandidate {
	id: string;
	label: string;
	description: string | null;
}

export interface ExplainMessageInput {
	locale: 'de' | 'en';
	taskMd: string;
	/** What the learner answered, as text. */
	answer: string;
	referenceSolutionMd: string | null;
	verdict: { outcome: string; firstErrorStep: number | null };
	candidates: readonly MisconceptionCandidate[];
}

/** The user message: the decision as plain facts, everything written by someone else as data. */
export function explainMessage(input: ExplainMessageInput): string {
	const language = input.locale === 'de' ? 'German' : 'English';
	const candidates = input.candidates.slice(0, MAX_MISCONCEPTION_CANDIDATES);
	const lines = [
		`Language: ${language}`,
		`Decision: ${input.verdict.outcome}`,
		input.verdict.firstErrorStep === null
			? 'First wrong step: none given'
			: `First wrong step: ${input.verdict.firstErrorStep}`,
		untrusted('task', input.taskMd),
		untrusted('answer', input.answer),
		untrusted('reference solution', input.referenceSolutionMd ?? 'none'),
		untrusted(
			'candidates',
			candidates.length === 0
				? 'none'
				: candidates
						.map((c) => `${c.id}: ${c.label}${c.description ? ` - ${c.description}` : ''}`)
						.join('\n')
		)
	];
	return lines.join('\n\n');
}
