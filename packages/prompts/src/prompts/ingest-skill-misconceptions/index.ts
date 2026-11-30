import { z } from 'zod';
import { definePrompt, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

export const ingestSkillMisconceptions = definePrompt({
	id: 'ingest.skill-misconceptions',
	version: 1,
	role: 'author',
	fragments: [role, task, untrustedDataRule],
	output: z.object({
		items: z.array(
			z.object({ skill_id: z.string(), label: z.string(), description_md: z.string() })
		)
	})
});
