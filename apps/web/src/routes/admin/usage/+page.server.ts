import { llmAdminDeps } from '#lib/server/admin/llm-services.ts';
import { loadUsage } from '#lib/server/admin/usage.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadUsage(llmAdminDeps(), event);
