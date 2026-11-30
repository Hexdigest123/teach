import { requireUser } from '#lib/server/auth/guard.ts';
import { getAuthServices } from '#lib/server/auth/index.ts';
import { stepUpResponse } from '#lib/server/auth/step-up.ts';
import { readJson } from '#lib/server/json.ts';
import type { RequestHandler } from './$types';

/** The answer of a passkey of the signed-in person to the challenge. It starts no new session. */
export const POST: RequestHandler = async (event) => {
	requireUser(event);
	const body = await readJson(event.request);
	return stepUpResponse(await getAuthServices().stepUp.confirmWithPasskey(event, body));
};
