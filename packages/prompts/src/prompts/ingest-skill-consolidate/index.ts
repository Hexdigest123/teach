import { z } from 'zod';
import { definePrompt, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

export const ingestSkillConsolidate = definePrompt({
	id: 'ingest.skill-consolidate',
	version: 1,
	role: 'author',
	fragments: [role, task, untrustedDataRule],
	output: z.object({
		groups: z.array(
			z.object({ keep_id: z.string(), merge_ids: z.array(z.string()), name: z.string() })
		)
	})
});
