import type { BetterAuthPlugin } from 'better-auth';
import { createAuthMiddleware, isAPIError } from 'better-auth/api';

/**
 * The paths that start a session or add a passkey, and answer with the session when they
 * do: Better Auth puts its token in the body, beside the cookie.
 */
export const sessionAnswerPaths: ReadonlySet<string> = new Set([
	'/sign-in/email-otp',
	'/passkey/verify-authentication',
	'/passkey/verify-registration'
]);

/** The body as it was, without the token of a session, at the top and in `session`. */
export function withoutSessionToken(body: object): object {
	const stripped: Record<string, unknown> = { ...body };
	delete stripped.token;
	if (typeof stripped.session === 'object' && stripped.session !== null) {
		const session: Record<string, unknown> = { ...stripped.session };
		delete session.token;
		stripped.session = session;
	}
	return stripped;
}

/**
 * The token of a session is a secret that the cookie holds, with the flags that keep a
 * script of the page from reading it. An answer that names it as well hands it to the
 * script that made the request, so the answers of the paths above do not: the cookie
 * is the one carrier. The cookie itself is set as before.
 */
export function cookieOnlySession() {
	return {
		id: 'cookie-only-session',
		hooks: {
			after: [
				{
					matcher: (context) => sessionAnswerPaths.has(context.path ?? ''),
					handler: createAuthMiddleware(async (ctx) => {
						const returned: unknown = ctx.context.returned;
						if (typeof returned !== 'object' || returned === null || isAPIError(returned)) return;
						if (!('token' in returned) && !('session' in returned)) return;
						return ctx.json(withoutSessionToken(returned));
					})
				}
			]
		}
	} satisfies BetterAuthPlugin;
}
