import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { submitProbe } from '#lib/server/diagnose/service.ts';
import { readJson } from '#lib/server/json.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import type { RequestHandler } from './$types';

/** The answer to a probe: stored and checked, and nothing is said about the verdict. */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const result = await submitProbe(
		getStudyDeps(),
		user,
		event.params.id,
		await readJson(event.request)
	);
	return json(result, { headers: { 'cache-control': 'no-store' } });
};
