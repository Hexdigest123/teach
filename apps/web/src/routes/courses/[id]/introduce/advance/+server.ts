import { error, json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { advanceIntroduction } from '#lib/server/diagnose/introduce.ts';
import { readJson } from '#lib/server/json.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import type { RequestHandler } from './$types';

/**
 * Moves an introduction to its next step; after the last one it is finished. `next`: where the
 * learner goes then (the summary of an introduction of the lesson path), or null.
 */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const body = (await readJson(event.request)) as { sessionId?: unknown };
	if (typeof body?.sessionId !== 'string') error(400, 'No session');
	const result = await advanceIntroduction(getStudyDeps(), user, event.params.id, body.sessionId);
	return json(result, { headers: { 'cache-control': 'no-store' } });
};
