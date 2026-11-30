import { building, dev } from '$app/env';
import { sequence } from '@sveltejs/kit/hooks';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { getTextDirection } from '#lib/paraglide/runtime.js';
import { paraglideMiddleware } from '#lib/paraglide/server.js';
import { createAuthentication } from '#lib/server/auth/authentication.ts';
import { getAuthServices } from '#lib/server/auth/index.ts';
import { closeConnections } from '#lib/server/connections.ts';
import { colorScheme, parseTheme, themeCookie } from '#lib/theme.ts';

export const init: ServerInit = () => {
	if (dev || building) return;
	// The adapter emits this after a stop signal, once pending requests are done.
	process.once('sveltekit:shutdown', () => void closeConnections());
};

const authentication = createAuthentication(getAuthServices);

const appearance: Handle = ({ event, resolve }) => {
	// Both values written into the page come from fixed lists, never from the request as it is.
	const theme = parseTheme(event.cookies.get(themeCookie));
	event.locals.theme = theme;

	return paraglideMiddleware(event.request, ({ request, locale }) =>
		resolve(
			{ ...event, request },
			{
				transformPageChunk: ({ html }) =>
					html
						.replace('%paraglide.lang%', locale)
						.replace('%paraglide.dir%', getTextDirection(locale))
						.replace('%app.theme%', theme)
						.replace('%app.color-scheme%', colorScheme(theme))
			}
		)
	);
};

// Authentication first: it answers /api/auth, loads the person and closes the routes
// that are not public, before anything else touches the request.
export const handle: Handle = sequence(authentication, appearance);
