import { llmAdminDeps } from '#lib/server/admin/llm-services.ts';
import {
	clearSlotAction,
	loadSlots,
	saveSlotAction,
	testSlotAction
} from '#lib/server/admin/slots.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadSlots(llmAdminDeps(), event);

export const actions = {
	save: (event) => saveSlotAction(llmAdminDeps(), event),
	clear: (event) => clearSlotAction(llmAdminDeps(), event),
	test: (event) => testSlotAction(llmAdminDeps(), event)
} satisfies Actions;
