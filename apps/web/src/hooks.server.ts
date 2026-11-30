import { building, dev } from '$app/env';
import { BETTER_AUTH_SECRET, ORIGIN } from '$app/env/private';
import { sequence } from '@sveltejs/kit/hooks';
import { assertSecretIsOwn } from '@teach/config';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { getTextDirection } from '#lib/paraglide/runtime.js';
import { paraglideMiddleware } from '#lib/paraglide/server.js';
import { createAuthentication } from '#lib/server/auth/authentication.ts';
import { getAuthServices, inviteFirstAdmin } from '#lib/server/auth/index.ts';
import { closeConnections } from '#lib/server/connections.ts';
import { closeAccountDataDeps } from '#lib/server/account-data/services.ts';
import { closeIngestQueue, startIngestQueue } from '#lib/server/courses/ingest-queue.ts';
import { closeHandwritingDeps } from '#lib/server/handwriting/deps.ts';
import { closeStudyDeps } from '#lib/server/study/deps.ts';
import { followLanguage, withLanguage } from '#lib/server/language.ts';
import { assertProductionOrigin } from '#lib/server/production-origin.ts';
import { cacheControl, securityHeaders } from '#lib/server/response-headers.ts';
import { createStyleNonce, withStyleNonce } from '#lib/server/style-nonce.ts';
import { colorScheme, parseTheme, themeCookie } from '#lib/theme.ts';

export const init: ServerInit = () => {
	if (building) return;
	// The server does not start with the secret of .env.example on https.
	assertSecretIsOwn(ORIGIN, BETTER_AUTH_SECRET);
	// And not with an origin that could not be the final domain: passkeys are bound to it.
	assertProductionOrigin(ORIGIN);
	// With ADMIN_EMAIL set and no admin yet, the first admin gets an invitation.
	void inviteFirstAdmin();
	// A stored upload is put in the queue of the worker to be parsed.
	startIngestQueue();
	if (dev) return;
	// The adapter emits this after a stop signal, once pending requests are done.
	process.once(
		'sveltekit:shutdown',
		() =>
			void Promise.all([
				closeIngestQueue(),
				closeStudyDeps(),
				closeHandwritingDeps(),
				closeAccountDataDeps()
			]).then(closeConnections)
	);
};

const authentication = createAuthentication(getAuthServices);

const appearance: Handle = ({ event, resolve }) => {
	// Both values written into the page come from fixed lists, never from the request as it is.
	const theme = parseTheme(event.cookies.get(themeCookie));
	event.locals.theme = theme;

	// The language of a signed-in person is the one on their account. The browser's cookie
	// follows it, so that the page in the browser reads the language the server wrote it in.
	// Signed out, the cookie and the browser's languages decide, as before.
	const person = event.locals.user;
	if (person !== null)
		followLanguage(event.cookies, person.locale, event.url.protocol === 'https:');
	const asked = person === null ? event.request : withLanguage(event.request, person.locale);

	// The nonce that lets a script make a style element, as the code editor does.
	const styleNonce = createStyleNonce();

	return paraglideMiddleware(asked, async ({ request, locale }) =>
		withStyleNonce(
			await resolve(
				{ ...event, request },
				{
					transformPageChunk: ({ html }) =>
						html
							.replace('%paraglide.lang%', locale)
							.replace('%paraglide.dir%', getTextDirection(locale))
							.replace('%app.theme%', theme)
							.replace('%app.color-scheme%', colorScheme(theme))
							.replace('%app.style-nonce%', styleNonce)
				}
			),
			styleNonce
		)
	);
};

// The security headers and the caching rule are set on whatever the rest answers, and so
// come first; the caching rule reads who the person is when the answer is there. Then
// authentication: it answers /api/auth, loads the person and closes the routes that are not
// public, before anything else touches the request.
export const handle: Handle = sequence(securityHeaders, cacheControl, authentication, appearance);
