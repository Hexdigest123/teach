import { z } from 'zod';
import { definePrompt, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

export const ingestSkillEdges = definePrompt({
	id: 'ingest.skill-edges',
	version: 1,
	role: 'author',
	fragments: [role, task, untrustedDataRule],
	output: z.object({
		edges: z.array(
			z.object({
				from_id: z.string(),
				to_id: z.string(),
				type: z.enum(['requires', 'confusable']),
				rationale: z.string()
			})
		)
	})
});
