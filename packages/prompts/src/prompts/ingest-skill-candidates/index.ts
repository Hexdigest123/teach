import { z } from 'zod';
import { definePrompt, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

export const ingestSkillCandidates = definePrompt({
	id: 'ingest.skill-candidates',
	version: 1,
	role: 'author',
	fragments: [role, task, untrustedDataRule],
	output: z.object({
		skills: z.array(
			z.object({
				name: z.string(),
				description_md: z.string(),
				kind: z.enum(['procedural', 'conceptual', 'proof']),
				target_level: z.enum(['recall', 'apply', 'analyse']),
				chunk_refs: z.array(z.string())
			})
		)
	})
});
