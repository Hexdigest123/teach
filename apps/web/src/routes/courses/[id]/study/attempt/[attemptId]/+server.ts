import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import { loadAttemptState } from '#lib/server/study/service.ts';
import type { RequestHandler } from './$types';

/** Where an attempt stands: pending, or its verdict. For the page that waits for a queued check. */
export const GET: RequestHandler = async (event) => {
	const user = requireUser(event);
	const state = await loadAttemptState(
		getStudyDeps(),
		user,
		event.params.id,
		event.params.attemptId
	);
	return json(state, { headers: { 'cache-control': 'no-store' } });
};
