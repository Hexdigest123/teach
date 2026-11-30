import { redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getDb } from '#lib/server/connections.ts';
import { loadSessionSummary } from '#lib/server/summary/service.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	const summary = await loadSessionSummary(
		getDb(),
		user,
		event.params.id,
		event.url.searchParams.get('session')
	);
	// The session is not finished: its tasks are still to do.
	if (summary.state === 'open') {
		redirect(303, `/courses/${summary.courseId}/study?session=${summary.sessionId}`);
	}
	return { summary };
};
