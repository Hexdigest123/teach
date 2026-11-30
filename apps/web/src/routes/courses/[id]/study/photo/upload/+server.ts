import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getHandwritingDeps } from '#lib/server/handwriting/deps.ts';
import { uploadCapture } from '#lib/server/handwriting/service.ts';
import type { RequestHandler } from './$types';

/** The pages of one photographed answer: stored without their metadata, and queued for reading. */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const view = await uploadCapture(getHandwritingDeps(), user, event.params.id, event.request);
	return json(view, { status: 201, headers: { 'cache-control': 'no-store' } });
};
