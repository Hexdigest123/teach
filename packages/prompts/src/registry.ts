import type { Prompt } from './define';
import { adminSlotTest } from './prompts/admin-slot-test';
import { explainAttempt } from './prompts/explain-attempt';

/** Every prompt, by id. A prompt that is not listed here has no version lock and is not shipped. */
export const prompts = {
	[adminSlotTest.id]: adminSlotTest,
	[explainAttempt.id]: explainAttempt
} as const satisfies Record<string, Prompt>;

export type PromptId = keyof typeof prompts;
