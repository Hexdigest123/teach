import { requireUser } from '#lib/server/auth/guard.ts';
import { getAuthServices } from '#lib/server/auth/index.ts';
import { stepUpResponse } from '#lib/server/auth/step-up.ts';
import { readJson } from '#lib/server/json.ts';
import type { RequestHandler } from './$types';

/** The code that was mailed to the address of the signed-in person, to confirm it is them. */
export const POST: RequestHandler = async (event) => {
	requireUser(event);
	const body = await readJson(event.request);
	const code = typeof body === 'object' && body !== null && 'code' in body ? body.code : null;
	return stepUpResponse(await getAuthServices().stepUp.confirmWithCode(event, code));
};
