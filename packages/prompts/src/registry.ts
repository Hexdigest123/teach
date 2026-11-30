import type { Prompt } from './define';
import { adminSlotTest } from './prompts/admin-slot-test';

/** Every prompt, by id. A prompt that is not listed here has no version lock and is not shipped. */
export const prompts = {
	[adminSlotTest.id]: adminSlotTest
} as const satisfies Record<string, Prompt>;

export type PromptId = keyof typeof prompts;
