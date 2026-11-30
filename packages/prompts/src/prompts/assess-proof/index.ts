import { z } from 'zod';
import { definePrompt, untrusted, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

/**
 * The rubric assessment of a free-text proof (PRF-2), run twice by two slots that never see each
 * other's reply. The quotes it returns are checked by code against the learner's text.
 */
export const assessProof = definePrompt({
	id: 'assess.proof',
	version: 1,
	role: 'grader',
	fragments: [role, task, untrustedDataRule],
	output: z.object({
		criteria: z.array(
			z.object({
				id: z.string(),
				met: z.boolean(),
				quote: z.string().nullable()
			})
		)
	})
});

export interface AssessProofMessageInput {
	taskMd: string;
	referenceSolutionMd: string | null;
	criteria: readonly { id: string; text: string; points: number }[];
	/** What the learner wrote. */
	answer: string;
}

/** The user message: the rubric as data, the reference and the answer as untrusted material. */
export function assessProofMessage(input: AssessProofMessageInput): string {
	return [
		untrusted('task', input.taskMd),
		untrusted(
			'rubric',
			input.criteria.map((c) => `${c.id} (${c.points} points): ${c.text}`).join('\n')
		),
		untrusted('reference proof', input.referenceSolutionMd ?? 'none'),
		untrusted('learner proof', input.answer)
	].join('\n\n');
}
