import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { readJson } from '#lib/server/json.ts';
import { takeHint } from '#lib/server/study/hints.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import type { RequestHandler } from './$types';

/** The next rung of the hint ladder of a practice task. Check mode has none: it is refused there. */
export const POST: RequestHandler = async (event) => {
	const user = requireUser(event);
	const result = await takeHint(
		getStudyDeps(),
		user,
		event.params.id,
		await readJson(event.request)
	);
	return json(result, { headers: { 'cache-control': 'no-store' } });
};
