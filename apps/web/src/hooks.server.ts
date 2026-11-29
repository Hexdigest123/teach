import type { Handle } from '@sveltejs/kit/hooks';
import { getTextDirection } from '#lib/paraglide/runtime.js';
import { paraglideMiddleware } from '#lib/paraglide/server.js';
import { colorScheme, parseTheme, themeCookie } from '#lib/theme.ts';

export const handle: Handle = ({ event, resolve }) => {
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
