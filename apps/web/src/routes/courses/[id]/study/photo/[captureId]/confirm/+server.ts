import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getHandwritingDeps } from '#lib/server/handwriting/deps.ts';
import { confirmAnswer } from '#lib/server/handwriting/service.ts';
import { readJson } from '#lib/server/json.ts';
import type { RequestHandler } from './$types';

/** The confirmed text is the answer: it is checked like a typed one. Idempotent per capture. */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const result = await confirmAnswer(
		getHandwritingDeps(),
		user,
		event.params.id,
		event.params.captureId,
		await readJson(event.request)
	);
	return json(result, { headers: { 'cache-control': 'no-store' } });
};
