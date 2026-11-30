import { error, json } from '@sveltejs/kit';
import { requireUser } from '#lib/server/auth/guard.ts';
import { getAuthServices } from '#lib/server/auth/index.ts';
import { readJson } from '#lib/server/json.ts';
import { updateLanguage } from '#lib/server/settings/profile.ts';
import type { RequestHandler } from './$types';

/**
 * The language switch of a signed-in person: the language is stored on the
 * account first, and the switch then reloads the page in it.
 */
export const POST: RequestHandler = async (event) => {
	requireUser(event);
	const body = await readJson(event.request);
	const locale = typeof body === 'object' && body !== null && 'locale' in body ? body.locale : null;
	const { auth, auditor } = getAuthServices();
	const saved = await updateLanguage(
		{ auth, audit: (request, entry) => auditor.fromEvent(request, entry) },
		event,
		locale
	);
	if (!saved) error(400, 'This is not a language of the app');
	return json({ ok: true });
};
