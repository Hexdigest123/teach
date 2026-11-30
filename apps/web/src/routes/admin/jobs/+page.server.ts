import { loadJobs, retryJobAction } from '#lib/server/admin/jobs.ts';
import { llmAdminDeps } from '#lib/server/admin/llm-services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadJobs(llmAdminDeps(), event);

export const actions = {
	retry: (event) => retryJobAction(llmAdminDeps(), event)
} satisfies Actions;
