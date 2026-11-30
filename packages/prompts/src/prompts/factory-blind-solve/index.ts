import { z } from 'zod';
import { definePrompt, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

export const factoryBlindSolve = definePrompt({
	id: 'factory.blind-solve',
	version: 1,
	role: 'validator',
	fragments: [role, task, untrustedDataRule],
	output: z.object({ answer_json: z.string(), problem: z.string() })
});
