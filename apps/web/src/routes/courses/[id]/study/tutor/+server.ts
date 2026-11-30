import { requireUser } from '#lib/server/auth/guard.ts';
import { readJson } from '#lib/server/json.ts';
import { getStudyDeps } from '#lib/server/study/deps.ts';
import { streamTutor } from '#lib/server/tutor/service.ts';
import type { RequestHandler } from './$types';

/**
 * The tutor of practice mode, streamed. A session in check mode (or any mode but practice)
 * is refused before anything else happens: the mode is the property of the session.
 */
export const POST: RequestHandler = async (event) =>
	streamTutor(
		getStudyDeps(),
		requireUser(event),
		event.params.id,
		await readJson(event.request),
		event.request.signal
	);
