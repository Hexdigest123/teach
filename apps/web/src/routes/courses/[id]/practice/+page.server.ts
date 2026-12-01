import { loadPracticeHub } from '#lib/server/courses/dashboard.ts';
import { progressDeps } from '#lib/server/progress/services.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadPracticeHub(progressDeps(), event, event.params.id);
