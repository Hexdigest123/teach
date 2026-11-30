import {
	loadBudgets,
	removeBudgetAction,
	setBudgetAction
} from '#lib/server/admin/budgets.ts';
import { llmAdminDeps } from '#lib/server/admin/llm-services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadBudgets(llmAdminDeps(), event);

export const actions = {
	set: (event) => setBudgetAction(llmAdminDeps(), event),
	remove: (event) => removeBudgetAction(llmAdminDeps(), event)
} satisfies Actions;
