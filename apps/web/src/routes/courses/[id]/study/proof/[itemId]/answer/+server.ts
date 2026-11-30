import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { readJson } from '#lib/server/json.ts';
import { getProofDeps } from '#lib/server/proofs/deps.ts';
import { submitProofAnswer } from '#lib/server/proofs/service.ts';
import type { RequestHandler } from './$types';

/** The free-text proof of the person: stored as an attempt, and its two assessments queued. */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const state = await submitProofAnswer(
		getProofDeps(),
		user,
		event.params.id,
		event.params.itemId,
		await readJson(event.request)
	);
	return json(state, { headers: { 'cache-control': 'no-store' } });
};
