import type { RequestEvent } from '@sveltejs/kit';
import { addressOf, headersWithClientIp } from './client-ip.ts';
import type { Auth } from './config.ts';

/**
 * What the sign-out form of the app calls: ends the session that the request
 * carries. The audit entry is written by the hook of Better Auth, which knows
 * whose session it was, with the address the server saw and not one that the
 * request claims for itself. With the SvelteKit cookie plugin in place the
 * cookie is cleared on the response of the request.
 */
export function createSignOut(auth: Auth) {
	return function signOut(event: Pick<RequestEvent, 'request' | 'getClientAddress'>) {
		return auth.api.signOut({
			headers: headersWithClientIp(event.request.headers, addressOf(event))
		});
	};
}
