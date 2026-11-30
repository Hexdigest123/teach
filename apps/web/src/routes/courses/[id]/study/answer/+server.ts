import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { readJson } from '#lib/server/json.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import { submitAnswer } from '#lib/server/study/service.ts';
import type { RequestHandler } from './$types';

/** The answer to one task: stored as an attempt and checked. Idempotent per task and session. */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const result = await submitAnswer(
		getStudyDeps(),
		user,
		event.params.id,
		await readJson(event.request)
	);
	return json(result, { headers: { 'cache-control': 'no-store' } });
};
