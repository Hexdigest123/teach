import { error, redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { loadIntroducePage, startLessonIntroduction } from '#lib/server/diagnose/introduce.ts';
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
	/**
	 * Starts the introduction of one skill, as its intro node of the learner's lesson path: only
	 * when that is current or done (403). The path decides; the prerequisite gate is not lifted
	 * here, so an `anyway` of an older link is ignored.
	 */
	start: async (event) => {
		const user = requireUser(event);
		const skill = event.url.searchParams.get('skill');
		if (skill === null) error(400, 'No skill');
		const session = await startLessonIntroduction(getStudyDeps(), user, event.params.id, skill);
		redirect(303, `/courses/${event.params.id}/introduce?session=${session.id}`);
	}
};
