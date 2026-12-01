import { z } from 'zod';
import { definePrompt, untrustedDataRule } from '../../define';
import role from './01-role';
import parts from './02-parts';
import checkers from './03-checkers';
import purposes from './04-purposes';
import distractors from './05-distractors';
import output from './06-output';

export const factoryTemplate = definePrompt({
	id: 'factory.template',
	version: 2,
	role: 'author',
	fragments: [role, parts, checkers, purposes, distractors, output, untrustedDataRule],
	output: z.object({
		answer_type: z.string(),
		target_level: z.string(),
		prompt_template_md: z.string(),
		params: z.array(z.object({ name: z.string(), type: z.string() })),
		generator_code: z.string(),
		solver_code: z.string(),
		checker_primitive: z.string(),
		checker_options_json: z.string(),
		distractors: z.array(z.object({ misconception_id: z.string(), solver_code: z.string() })),
		hints: z.array(z.string()),
		solution_template_md: z.string(),
		worked_steps: z.array(z.object({ text_md: z.string(), principle: z.string() })),
		task_kind: z.string(),
		expected_seconds: z.number().int()
	})
});
