import { z } from 'zod';
import { definePrompt, untrusted, untrustedDataRule } from '../../define';
import role from './01-role';
import task from './02-task';

/** The test call of the admin's model slot screen. */
export const adminSlotTest = definePrompt({
	id: 'admin.slot-test',
	version: 1,
	fragments: [role, task, untrustedDataRule],
	output: z.object({ ok: z.boolean(), echo: z.string() })
});

export function slotTestMessage(word: string): string {
	return untrusted('word', word);
}
