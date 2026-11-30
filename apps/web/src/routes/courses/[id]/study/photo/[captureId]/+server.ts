import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getHandwritingDeps } from '#lib/server/handwriting/deps.ts';
import { loadCapture } from '#lib/server/handwriting/service.ts';
import type { RequestHandler } from './$types';

/** Where a photographed answer stands: being read, or the reading. Only for the person who took it. */
export const GET: RequestHandler = async (event) => {
	const user = requireUser(event);
	const view = await loadCapture(
		getHandwritingDeps(),
		user,
		event.params.id,
		event.params.captureId
	);
	return json(view, { headers: { 'cache-control': 'no-store' } });
};
