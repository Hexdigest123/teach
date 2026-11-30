import { withClientIp } from './client-ip.ts';
import type { Auth } from './config.ts';

/** Where Better Auth's HTTP handler answers. */
export const authBasePath = '/api/auth';

/**
 * The paths of Better Auth that the browser calls: the sign-in page, the passkey
 * ceremonies and the request for a code, and nothing else. Anything else answers
 * 404, whatever the plugins add, so a new endpoint is a decision made here and not a
 * side effect of an upgrade. Server code that needs the others calls `auth.api`
 * itself and checks for itself whose data it is; that is how the settings end
 * sessions, change the profile and list passkeys, and how the sign-out form works.
 * surface.spec.ts compares both lists with the endpoints that Better Auth actually has,
 * and the exposed one with what the code of the browser calls.
 */
export const exposedPaths: ReadonlySet<string> = new Set([
	'/sign-in/email-otp',
	'/email-otp/send-verification-otp',
	'/passkey/generate-authenticate-options',
	'/passkey/verify-authentication',
	'/passkey/generate-register-options',
	'/passkey/verify-registration'
]);

/**
 * Paths that exist in Better Auth and that the browser does not call: there are no
 * passwords and no social sign-in, the address is changed by an admin, and nobody
 * deletes an account through Better Auth. Reading and ending sessions, changing the
 * profile, listing passkeys and signing out are done by form actions and loads of the
 * app, which look at whose it is before they ask Better Auth, and answer for an id of
 * another person as they do for an id that nobody has. Paths that take a token or an
 * id of anyone are not left open beside them.
 * Renaming and removing a passkey are server actions of the settings, which check who
 * owns the passkey the same way for an id that does not exist, write the audit entry,
 * and ask the last passkey for the step-up check, a passkey or a code from the last
 * ten minutes.
 */
export const blockedPaths: ReadonlySet<string> = new Set([
	'/get-session',
	'/list-sessions',
	'/revoke-session',
	'/revoke-sessions',
	'/revoke-other-sessions',
	'/sign-out',
	'/update-user',
	'/passkey/list-user-passkeys',
	'/ok',
	'/error',
	'/account-info',
	'/callback/:id',
	'/change-email',
	'/change-password',
	'/delete-user',
	'/delete-user/callback',
	'/forget-password/email-otp',
	'/get-access-token',
	'/link-social',
	'/list-accounts',
	'/refresh-token',
	'/request-password-reset',
	'/reset-password',
	'/reset-password/:token',
	'/send-verification-email',
	'/sign-in/email',
	'/sign-in/social',
	'/sign-up/email',
	'/unlink-account',
	'/update-session',
	'/verify-email',
	'/verify-password',
	'/email-otp/change-email',
	'/email-otp/check-verification-otp',
	'/email-otp/request-email-change',
	'/email-otp/request-password-reset',
	'/email-otp/reset-password',
	'/email-otp/verify-email',
	'/passkey/delete-passkey',
	'/passkey/update-passkey'
]);

/**
 * Hands a request under /api/auth to Better Auth if the path is one the app
 * uses. `address` is the address of the client as the server saw it; what the
 * client sent about itself is dropped.
 */
export async function handleAuthRequest(
	auth: Auth,
	request: Request,
	address: string | undefined
): Promise<Response> {
	const path = new URL(request.url).pathname.slice(authBasePath.length);
	if (!exposedPaths.has(path)) return new Response('Not Found', { status: 404 });
	return auth.handler(withClientIp(request, address));
}
