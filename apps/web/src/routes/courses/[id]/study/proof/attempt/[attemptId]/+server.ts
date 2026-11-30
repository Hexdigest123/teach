import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { readJson } from '#lib/server/json.ts';
import { getProofDeps } from '#lib/server/proofs/deps.ts';
import { loadProofState, submitSelfAssessment } from '#lib/server/proofs/service.ts';
import type { RequestHandler } from './$types';

const headers = { 'cache-control': 'no-store' };

/** Where a proof stands: awaiting the person's own assessment, waiting for the AI, or its result. */
export const GET: RequestHandler = async (event) => {
	const user = requireUser(event);
	const state = await loadProofState(getProofDeps(), user, event.params.id, event.params.attemptId);
	return json(state, { headers });
};

/** The criteria the person ticked. Recorded once, before the AI assessment is shown. */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const state = await submitSelfAssessment(
		getProofDeps(),
		user,
		event.params.id,
		event.params.attemptId,
		await readJson(event.request)
	);
	return json(state, { headers });
};
