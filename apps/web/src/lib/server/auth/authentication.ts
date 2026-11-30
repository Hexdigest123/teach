import { error, type RequestEvent } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import { accessFor, type Access } from './access.ts';
import type { AuthServices } from './config.ts';
import { authBasePath, handleAuthRequest } from './handler.ts';
import { requireAdmin, requireUser } from './guard.ts';
import type { SessionInfo, SessionUser } from './types.ts';

/** The address of the client as the server saw it. Not available everywhere, as in tests. */
function addressOf(event: RequestEvent): string | undefined {
	try {
		return event.getClientAddress();
	} catch {
		return undefined;
	}
}

type Signed =
	| { state: 'out' }
	| { state: 'in'; user: SessionUser; session: SessionInfo }
	/** Redis or the database could not be asked, so nobody knows who this is. */
	| { state: 'unknown' };

async function load(auth: AuthServices['auth'], request: Request): Promise<Signed> {
	try {
		const found = await auth.api.getSession({ headers: request.headers });
		if (found === null) return { state: 'out' };
		const { user, session } = found;
		return {
			state: 'in',
			// Picked field by field: what is stored on the user is not all for pages.
			user: {
				id: user.id,
				email: user.email,
				name: user.name,
				role: user.role as SessionUser['role'],
				locale: user.locale as SessionUser['locale'],
				timeZone: user.timeZone
			},
			session: { id: session.id, expiresAt: session.expiresAt }
		};
	} catch (cause) {
		console.error(
			JSON.stringify({
				level: 'error',
				event: 'session_lookup_failed',
				reason: cause instanceof Error ? cause.name : 'unknown'
			})
		);
		return { state: 'unknown' };
	}
}

/**
 * The first hook of the app. It hands /api/auth to Better Auth, then puts the
 * signed-in person into `event.locals` and applies the access of the route.
 * The access is decided in access.ts, and a route that is not listed there
 * needs a signed-in user, so a `+server` endpoint is closed unless someone
 * opened it on purpose.
 *
 * A request that matched no route is passed on, to answer 404. When the
 * session cannot be looked up, routes that are public still work, and the
 * others answer 503, because redirecting to the sign-in page would tell a
 * signed-in person that they are signed out.
 */
export function createAuthentication(
	getServices: () => AuthServices,
	accessOf: (routeId: string) => Access = accessFor
): Handle {
	return async ({ event, resolve }) => {
		const { auth } = getServices();

		if (event.url.pathname.startsWith(`${authBasePath}/`)) {
			return handleAuthRequest(auth, event.request, addressOf(event));
		}

		event.locals.user = null;
		event.locals.session = null;
		const routeId = event.route.id;
		if (routeId === null) return resolve(event);

		const signed = await load(auth, event.request);
		if (signed.state === 'in') {
			event.locals.user = signed.user;
			event.locals.session = signed.session;
		}

		const access = accessOf(routeId);
		if (access !== 'public') {
			if (signed.state === 'unknown') error(503, 'Sign-in is not available right now');
			if (access === 'admin') requireAdmin(event);
			else requireUser(event);
		}
		return resolve(event);
	};
}
