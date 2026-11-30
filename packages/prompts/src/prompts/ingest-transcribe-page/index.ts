import { z } from 'zod';
import { definePrompt, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

export const ingestTranscribePage = definePrompt({
	id: 'ingest.transcribe-page',
	version: 1,
	role: 'vision',
	fragments: [role, task, untrustedDataRule],
	output: z.object({ markdown: z.string(), legible: z.boolean() })
});
