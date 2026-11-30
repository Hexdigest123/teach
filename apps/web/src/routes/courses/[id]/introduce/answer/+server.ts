import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { submitIntroAnswer } from '#lib/server/diagnose/introduce.ts';
import { readJson } from '#lib/server/json.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import type { RequestHandler } from './$types';

/** The answer to a step of an introduction: stored, checked, and answered with its verdict. */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const result = await submitIntroAnswer(
		getStudyDeps(),
		user,
		event.params.id,
		await readJson(event.request)
	);
	return json(result, { headers: { 'cache-control': 'no-store' } });
};
