import type { Cookies } from '@sveltejs/kit';
import type { Locale } from '@teach/core';
import { cookieMaxAge, cookieName } from '#lib/paraglide/runtime.js';

/**
 * The request as if the browser had sent the cookie of Paraglide with this
 * language, whatever it sent. This is how the language of an account decides
 * the language of its pages: Paraglide reads the request and nothing else.
 */
export function withLanguage(request: Request, locale: Locale): Request {
	const headers = new Headers(request.headers);
	const others = (headers.get('cookie') ?? '')
		.split(';')
		.map((pair) => pair.trim())
		.filter((pair) => pair !== '' && !pair.startsWith(`${cookieName}=`));
	headers.set('cookie', [...others, `${cookieName}=${locale}`].join('; '));
	return new Request(request, { headers });
}

/**
 * Makes the browser's cookie of Paraglide say `locale`, so that the code that
 * runs in the browser reads the same language as the server did. The cookie is
 * set only when it says something else.
 */
export function followLanguage(cookies: Cookies, locale: Locale, secure: boolean): void {
	if (cookies.get(cookieName) === locale) return;
	// Not HttpOnly: the language switch and Paraglide read it in the browser.
	cookies.set(cookieName, locale, {
		path: '/',
		maxAge: cookieMaxAge,
		httpOnly: false,
		sameSite: 'lax',
		secure
	});
}
