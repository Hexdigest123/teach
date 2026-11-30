import type { Handle } from '@sveltejs/kit/hooks';

/**
 * What a browser may do on the site's pages, other than what the content security policy
 * of the app already decides. Passkeys are the one thing that must work, so they are allowed
 * for the site itself. Nothing else is: the camera is for the handwriting of a later
 * milestone, and it is allowed there when that exists.
 */
export const permissionsPolicy = [
	'publickey-credentials-get=(self)',
	'publickey-credentials-create=(self)',
	'camera=()',
	'microphone=()',
	'geolocation=()'
].join(', ');

/** What the browser tells another site about where a visitor came from, unless a page says more. */
export const defaultReferrerPolicy = 'strict-origin-when-cross-origin';

const fixed: Readonly<Record<string, string>> = {
	// A file is what its content type says, and nothing else.
	'x-content-type-options': 'nosniff',
	// The content security policy forbids framing as well; older browsers know only this one.
	'x-frame-options': 'DENY',
	'permissions-policy': permissionsPolicy
};

/**
 * The response with these headers set. The headers of some responses are frozen, as those of
 * `Response.redirect` are, and then the response is copied.
 */
export function withHeaders(
	response: Response,
	headers: Readonly<Record<string, string>>,
	unlessSet: Readonly<Record<string, string>> = {}
): Response {
	const set = (target: Response) => {
		for (const [name, value] of Object.entries(headers)) target.headers.set(name, value);
		for (const [name, value] of Object.entries(unlessSet)) {
			if (!target.headers.has(name)) target.headers.set(name, value);
		}
		return target;
	};
	try {
		return set(response);
	} catch {
		return set(new Response(response.body, response));
	}
}

/**
 * The security headers of every response that the hooks see: pages, the answers of form
 * actions, endpoints and the error pages that SvelteKit renders. Not those of the files of
 * the build, which the adapter serves before the hooks run, and not a redirect or an error
 * that a hook itself throws, which SvelteKit makes outside of them; the proxy sets the same
 * headers for those. A page that sets a stricter referrer policy of its own, as the invitation
 * page does, keeps it.
 */
export const securityHeaders: Handle = async ({ event, resolve }) =>
	withHeaders(await resolve(event), fixed, { 'referrer-policy': defaultReferrerPolicy });

/** What a browser and a proxy may keep of an answer that is for one person. */
export const privateCaching = 'private, no-store';

/** The places that are for one person whoever asks: where people sign in, and Better Auth. */
const alwaysPrivate = (path: string, routeId: string | null) =>
	routeId === '/sign-in' || path.startsWith('/api/auth/');

/**
 * Nothing that a signed-in person is shown or sends is kept by the browser or by a proxy, so
 * that the Back button after signing out does not bring a page back from the cache. It holds
 * for the pages, the answers of forms and endpoints, and the pages of errors, and it is also
 * the rule for the sign-in page and for Better Auth, whose answers carry challenges and
 * cookies. What a page says for itself stays when it says `no-store`, as the invitation
 * page and the health check do, and anything weaker is replaced. The files of the build,
 * which the adapter serves, keep their own immutable caching.
 */
export const cacheControl: Handle = async ({ event, resolve }) => {
	const response = await resolve(event);
	// Read after the hooks that follow have run: they are what finds out who it is.
	const signedIn = event.locals.user != null;
	if (!signedIn && !alwaysPrivate(event.url.pathname, event.route.id)) return response;
	if (response.headers.get('cache-control')?.includes('no-store')) return response;
	return withHeaders(response, { 'cache-control': privateCaching });
};
