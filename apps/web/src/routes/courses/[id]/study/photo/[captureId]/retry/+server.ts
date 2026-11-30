import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getHandwritingDeps } from '#lib/server/handwriting/deps.ts';
import { retryCapture } from '#lib/server/handwriting/service.ts';
import type { RequestHandler } from './$types';

/** Reads the photos again after the reading failed. */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const view = await retryCapture(
		getHandwritingDeps(),
		user,
		event.params.id,
		event.params.captureId
	);
	return json(view, { headers: { 'cache-control': 'no-store' } });
};
