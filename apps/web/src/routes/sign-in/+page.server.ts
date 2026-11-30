import { redirect } from '@sveltejs/kit';
import { safeRedirectTarget } from '#lib/redirect.ts';
import { signInPath } from '#lib/server/auth/guard.ts';
import { codeAttempts, codeValidMinutes } from '#lib/server/auth/rate-limit.ts';
import type { PageServerLoad } from './$types';

/** Where to go after signing in: a place on this site, and never this page again. */
function destination(value: string | null): string {
	const target = safeRedirectTarget(value);
	return new URL(target, 'http://site.invalid').pathname === signInPath ? '/' : target;
}

export const load: PageServerLoad = ({ locals, url }) => {
	const redirectTo = destination(url.searchParams.get('redirectTo'));
	// Someone who is signed in has nothing to do here.
	if (locals.user !== null) redirect(303, redirectTo);
	return { redirectTo, codeAttempts, codeValidMinutes };
};
