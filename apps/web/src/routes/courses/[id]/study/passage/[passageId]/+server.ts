import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import { loadPassage } from '#lib/server/study/passage.ts';
import type { RequestHandler } from './$types';

/** A passage of the course material that an explanation cites, for the passage viewer. */
export const GET: RequestHandler = async (event) => {
	const user = requireUser(event);
	const passage = await loadPassage(getStudyDeps(), user, event.params.id, event.params.passageId);
	return json(passage, { headers: { 'cache-control': 'private, no-store' } });
};
