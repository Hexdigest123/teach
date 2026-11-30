import { z } from 'zod';
import { definePrompt, untrusted, untrustedDataRule } from '../../define';
import role from './01-role';
import rules from './02-rules';
import shape from './03-shape';

/** One part of the answer as the model read it. Written for strict structured output: nothing is optional. */
const part = z.object({
	text: z.string(),
	uncertain: z.boolean(),
	page: z.number().int(),
	box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).nullable()
});

/** What the vision slot returns for a photographed answer. */
export const handwritingOutput = z.object({
	legible: z.boolean(),
	final_answer: part.nullable(),
	steps: z.array(part),
	matrix: z.array(z.array(part)),
	gaps: z.array(z.object({ id: z.string(), part })),
	code: part.nullable()
});
export type HandwritingOutput = z.infer<typeof handwritingOutput>;
export type HandwritingPart = z.infer<typeof part>;

/** The transcription of a photographed answer (CHK-5), read by the vision slot. It transcribes and never corrects. */
export const handwritingTranscribe = definePrompt({
	id: 'handwriting.transcribe',
	version: 1,
	role: 'vision',
	fragments: [role, rules, shape, untrustedDataRule],
	output: handwritingOutput
});

export type HandwritingKind = 'formula' | 'set' | 'matrix' | 'steps' | 'gaps' | 'code';

export interface HandwritingMessageInput {
	kind: HandwritingKind;
	/** The text of the task, for the vocabulary and the notation only. */
	taskMd: string;
	/** For the kind "gaps": the ids of the gaps, in order. */
	gapIds: readonly string[];
	pageCount: number;
}

/** The text part of the user message; the pages follow it as images. */
export function handwritingMessage(input: HandwritingMessageInput): string {
	const lines = [
		`Kind of answer: ${input.kind}`,
		`Pages: ${input.pageCount}`,
		input.kind === 'gaps' ? `Gap ids: ${input.gapIds.join(', ')}` : null,
		'The task is given only so that you know the notation. It is not a hint about the answer.',
		untrusted('task', input.taskMd)
	];
	return lines.filter((line): line is string => line !== null).join('\n\n');
}
