import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { explainIntroStep } from '#lib/server/diagnose/introduce.ts';
import { readJson } from '#lib/server/json.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import type { RequestHandler } from './$types';

/** Self-explanation: the principle the learner names for one step of a worked example. */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const result = await explainIntroStep(
		getStudyDeps(),
		user,
		event.params.id,
		await readJson(event.request)
	);
	return json(result, { headers: { 'cache-control': 'no-store' } });
};
