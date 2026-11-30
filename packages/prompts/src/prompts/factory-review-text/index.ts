import { z } from 'zod';
import { definePrompt, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

export const factoryReviewText = definePrompt({
	id: 'factory.review-text',
	version: 1,
	role: 'validator',
	fragments: [role, task, untrustedDataRule],
	output: z.object({
		reveals_answer: z.boolean(),
		ambiguous: z.boolean(),
		other_notation: z.boolean(),
		missing_reference: z.boolean(),
		notes: z.string()
	})
});
