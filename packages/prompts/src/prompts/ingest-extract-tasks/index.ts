import { z } from 'zod';
import { definePrompt, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

export const ingestExtractTasks = definePrompt({
	id: 'ingest.extract-tasks',
	version: 1,
	role: 'author',
	fragments: [role, task, untrustedDataRule],
	output: z.object({
		items: z.array(
			z.object({
				role: z.enum(['task', 'solution']),
				label: z.string(),
				parent_label: z.string().nullable(),
				text_md: z.string(),
				points: z.number().nullable(),
				page_from: z.number().int(),
				page_to: z.number().int()
			})
		)
	})
});
