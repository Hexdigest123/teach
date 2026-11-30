import { redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import { loadStudyPage, startCheckSession } from '#lib/server/study/service.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	return loadStudyPage(
		getStudyDeps(),
		user,
		event.params.id,
		event.url.searchParams.get('session')
	);
};

export const actions: Actions = {
	/** Starts a check session and opens it. */
	start: async (event) => {
		const user = requireUser(event);
		const session = await startCheckSession(getStudyDeps(), user, event.params.id);
		redirect(303, `/courses/${event.params.id}/study?session=${session.id}`);
	}
};
