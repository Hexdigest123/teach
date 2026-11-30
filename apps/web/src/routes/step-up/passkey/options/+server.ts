import { json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getAuthServices } from '#lib/server/auth/index.ts';
import { stepUpResponse } from '#lib/server/auth/step-up.ts';
import type { RequestHandler } from './$types';

/** The challenge that a passkey of the signed-in person answers to confirm it is them. */
export const POST: RequestHandler = async (event) => {
	requireUser(event);
	const result = await getAuthServices().stepUp.passkeyOptions(event);
	return result.ok ? json(result.options) : stepUpResponse(result);
};
