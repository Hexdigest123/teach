import { loadDashboard } from '#lib/server/courses/dashboard.ts';
import { progressDeps } from '#lib/server/progress/services.ts';
import type { PageServerLoad } from './$types';

// A chest that has just been opened comes back here with its key, so that the path celebrates it.
export const load: PageServerLoad = async (event) => ({
	...(await loadDashboard(progressDeps(), event, event.params.id)),
	opened: event.url.searchParams.get('opened')
});
