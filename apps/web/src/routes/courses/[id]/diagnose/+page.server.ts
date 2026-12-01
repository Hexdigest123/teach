import { redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import {
	finishReview,
	loadDiagnosePage,
	skipDiagnosis,
	startConfirmation,
	startDiagnosis,
	stopDiagnosis
} from '#lib/server/diagnose/service.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	const user = requireUser(event);
	return loadDiagnosePage(getStudyDeps(), user, event.params.id);
};

export const actions: Actions = {
	/** Opens the placement, or goes back to the one that is open. */
	start: async (event) => {
		const user = requireUser(event);
		await startDiagnosis(getStudyDeps(), user, event.params.id);
		return { ok: true };
	},
	/** Skips it: every skill starts as unseen and nothing is earned. */
	skip: async (event) => {
		const user = requireUser(event);
		await skipDiagnosis(getStudyDeps(), user, event.params.id);
		return { ok: true };
	},
	/** The person stops: what was answered is the result. */
	stop: async (event) => {
		const user = requireUser(event);
		await stopDiagnosis(getStudyDeps(), user, event.params.id);
		return { ok: true };
	},
	/** The answered probes were gone through: the result comes next. */
	reviewed: async (event) => {
		const user = requireUser(event);
		await finishReview(getStudyDeps(), user, event.params.id);
		return { ok: true };
	},
	/** The confirmation check: an ordinary check session over the provisional skills. */
	confirm: async (event) => {
		const user = requireUser(event);
		const session = await startConfirmation(getStudyDeps(), user, event.params.id);
		redirect(303, `/courses/${event.params.id}/study?session=${session.id}`);
	}
};
