import { redirect, type RequestEvent } from '@sveltejs/kit';
import { requireUser } from '../auth/guard.ts';

/** What the welcome page reads of a request. */
export type WelcomeEvent = Pick<RequestEvent, 'locals' | 'url' | 'request' | 'isDataRequest'>;

export interface WelcomeDeps {
	/** The passkeys of the person whose session the headers carry; see Better Auth's listPasskeys. */
	listPasskeys: (headers: Headers) => Promise<readonly unknown[]>;
}

/**
 * The page that follows a new account: it offers a passkey on this device. It
 * is for the person who is signed in, and only while they have none: with a
 * passkey there is nothing to offer, and the page leads to the start.
 */
export async function loadWelcome(deps: WelcomeDeps, event: WelcomeEvent) {
	const user = requireUser(event);
	const passkeys = await deps.listPasskeys(event.request.headers);
	if (passkeys.length > 0) redirect(303, '/');
	// An account from before names were asked for is called by its address.
	return { name: user.name.trim() === '' ? user.email : user.name };
}
