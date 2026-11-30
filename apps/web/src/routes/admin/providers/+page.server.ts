import { llmAdminDeps } from '#lib/server/admin/llm-services.ts';
import {
	createProviderAction,
	deleteProviderAction,
	loadProviders,
	rotateKeysAction,
	updateProviderAction
} from '#lib/server/admin/providers.ts';
import type { Actions, PageServerLoad } from './$types';

// Each one asks for an admin itself: an action does not run the loads. Every change of a
// provider also asks for the step-up check, before it reads the form.
export const load: PageServerLoad = (event) => loadProviders(llmAdminDeps(), event);

export const actions = {
	create: (event) => createProviderAction(llmAdminDeps(), event),
	update: (event) => updateProviderAction(llmAdminDeps(), event),
	delete: (event) => deleteProviderAction(llmAdminDeps(), event),
	rotate: (event) => rotateKeysAction(llmAdminDeps(), event)
} satisfies Actions;
