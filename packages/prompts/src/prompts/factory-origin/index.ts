import { z } from 'zod';
import { definePrompt, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

export const factoryOrigin = definePrompt({
	id: 'factory.origin',
	version: 1,
	role: 'validator',
	fragments: [role, task, untrustedDataRule],
	output: z.object({ can_extract: z.boolean(), code: z.string() })
});
