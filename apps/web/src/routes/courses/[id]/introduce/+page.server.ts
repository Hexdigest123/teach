import { error, redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { loadIntroducePage, startIntroduction } from '#lib/server/diagnose/introduce.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	return loadIntroducePage(
		getStudyDeps(),
		user,
		event.params.id,
		event.url.searchParams.get('skill'),
		event.url.searchParams.get('session')
	);
};

export const actions: Actions = {
	/** Starts the introduction of one skill; `anyway` lifts the prerequisite gate for it. */
	start: async (event) => {
		const user = requireUser(event);
		const skill = event.url.searchParams.get('skill');
		if (skill === null) error(400, 'No skill');
		const session = await startIntroduction(
			getStudyDeps(),
			user,
			event.params.id,
			skill,
			event.url.searchParams.get('anyway') === '1'
		);
		redirect(303, `/courses/${event.params.id}/introduce?session=${session.id}`);
	}
};
