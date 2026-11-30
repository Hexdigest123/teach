import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import { safeRedirectTarget } from '#lib/redirect.ts';
import type { SessionUser } from './types.ts';

export const signInPath = '/sign-in';

/** What the guards read of a request. */
export type GuardEvent = Pick<RequestEvent, 'locals' | 'url' | 'request' | 'isDataRequest'>;

/**
 * Where to send a person who is not signed in: the sign-in page, with the
 * place they wanted as `redirectTo` when coming back to it makes sense, that
 * is for a page that was fetched and not for a form that was sent.
 */
export function signInLocation(event: Pick<GuardEvent, 'url' | 'request'>): string {
	if (event.request.method !== 'GET' && event.request.method !== 'HEAD') return signInPath;
	const target = safeRedirectTarget(event.url.pathname + event.url.search, '');
	return target === '' ? signInPath : `${signInPath}?redirectTo=${encodeURIComponent(target)}`;
}

function wantsJson(event: GuardEvent): boolean {
	// Client-side navigation asks for data and handles a redirect itself, and so
	// does a form that was sent with use:enhance, which also accepts JSON.
	if (event.isDataRequest) return false;
	if (event.request.headers.get('x-sveltekit-action') === 'true') return false;
	const accept = event.request.headers.get('accept') ?? '';
	return accept.includes('application/json') && !accept.includes('text/html');
}

/**
 * The signed-in person. Without one a page request is redirected to the
 * sign-in page, and a request that asks for JSON gets a 401. Throws, so the
 * caller continues only with a person.
 */
export function requireUser(event: GuardEvent): SessionUser {
	const { user } = event.locals;
	if (user !== null) return user;
	if (wantsJson(event)) error(401, 'Sign in to continue');
	redirect(303, signInLocation(event));
}

/** The signed-in person, who must be an admin. Anyone else gets a 403. */
export function requireAdmin(event: GuardEvent): SessionUser {
	const user = requireUser(event);
	if (user.role !== 'admin') error(403, 'Only admins may do this');
	return user;
}
