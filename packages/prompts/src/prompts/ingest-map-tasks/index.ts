import { z } from 'zod';
import { definePrompt, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

export const ingestMapTasks = definePrompt({
	id: 'ingest.map-tasks',
	version: 1,
	role: 'author',
	fragments: [role, task, untrustedDataRule],
	output: z.object({
		mappings: z.array(
			z.object({
				task_id: z.string(),
				primary_skill_id: z.string(),
				secondary_skill_ids: z.array(z.string())
			})
		)
	})
});
