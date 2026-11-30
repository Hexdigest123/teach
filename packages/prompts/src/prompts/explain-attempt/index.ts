import { z } from 'zod';
import { definePrompt, untrusted, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

/** The most candidates a task may offer; docs/03: a skill has at most five active misconceptions. */
export const MAX_MISCONCEPTION_CANDIDATES = 5;

/** The explanation after a verdict (CHK-6), written by the explainer slot. */
export const explainAttempt = definePrompt({
	id: 'explain.attempt',
	version: 2,
	role: 'explainer',
	fragments: [role, task, untrustedDataRule],
	output: z.object({
		misconceptionId: z.string().nullable(),
		explanationMd: z.string().min(1),
		citations: z.array(z.object({ passageId: z.string(), sentence: z.string() }))
	})
});

export interface MisconceptionCandidate {
	id: string;
	label: string;
	description: string | null;
}

/** A passage of the uploaded material that an explanation may cite. */
export interface CitablePassage {
	id: string;
	/** Where it is from, such as the file name and pages. */
	label: string;
	textMd: string;
}

/** How many passages the explainer is offered, and how much of each. */
export const MAX_CITABLE_PASSAGES = 6;
export const MAX_PASSAGE_CHARS = 1200;

export interface ExplainMessageInput {
	locale: 'de' | 'en';
	taskMd: string;
	/** What the learner answered, as text. */
	answer: string;
	referenceSolutionMd: string | null;
	verdict: { outcome: string; firstErrorStep: number | null };
	candidates: readonly MisconceptionCandidate[];
	/** Passages of the course material the task is about; none when the material is not processed. */
	passages?: readonly CitablePassage[];
}

/** The user message: the decision as plain facts, everything written by someone else as data. */
export function explainMessage(input: ExplainMessageInput): string {
	const language = input.locale === 'de' ? 'German' : 'English';
	const candidates = input.candidates.slice(0, MAX_MISCONCEPTION_CANDIDATES);
	const passages = (input.passages ?? []).slice(0, MAX_CITABLE_PASSAGES);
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
		),
		untrusted(
			'passages',
			passages.length === 0
				? 'none'
				: passages
						.map((p) => `${p.id} (${p.label}):\n${p.textMd.slice(0, MAX_PASSAGE_CHARS)}`)
						.join('\n\n')
		)
	];
	return lines.join('\n\n');
}
