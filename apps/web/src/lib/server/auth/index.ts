import { ADMIN_EMAIL, BETTER_AUTH_SECRET, ORIGIN } from '$app/env/private';
import { getRequestEvent } from '$app/server';
import type { RequestEvent } from '@sveltejs/kit';
import type { Actor } from '@teach/db';
import { getDb, getMailer, getRedis } from '../connections.ts';
import type { EventAudit } from './audit.ts';
import { bootstrapFirstAdmin } from './bootstrap.ts';
import { createAuthServices, type AuthServices } from './config.ts';
import { createSignOut } from './sign-out.ts';

let services: AuthServices | undefined;

/** Better Auth and what goes with it, created on first use from the validated environment. */
export function getAuthServices(): AuthServices {
	services ??= createAuthServices({
		db: getDb(),
		redis: getRedis(),
		mailer: getMailer(),
		origin: ORIGIN,
		secret: BETTER_AUTH_SECRET,
		getRequestEvent
	});
	return services;
}

export function getAuth(): AuthServices['auth'] {
	return getAuthServices().auth;
}

/** Accepts an invitation for the person behind this request and signs them in; see createInvitationAcceptor. */
export const acceptInvitationFromEvent: AuthServices['acceptInvitation'] = (event, input) =>
	getAuthServices().acceptInvitation(event, input);

/** Looks up the invitation of a link, counting the visit against the address; see createInvitationOpener. */
export const openInvitation: AuthServices['openInvitation'] = (token, address, now) =>
	getAuthServices().openInvitation(token, address, now);

/** Ends the session of the person behind this request; see createSignOut. */
export const signOutFromEvent: ReturnType<typeof createSignOut> = (event) =>
	createSignOut(getAuth())(event);

/**
 * Writes an audit entry for what the person behind this request did: the actor
 * is the signed-in person and the address of the client is kept as a keyed hash.
 */
export function auditFromEvent(event: RequestEvent, entry: EventAudit): Promise<void> {
	return getAuthServices().auditor.fromEvent(event, entry);
}

/**
 * Throws a 403 with the code `step_up_required` unless the session behind this request
 * confirmed itself with a passkey or an email code in the last ten minutes. Sensitive
 * actions call it first; see createStepUp.
 */
export function requireStepUp(
	event: Pick<RequestEvent, 'locals' | 'getClientAddress'>
): Promise<void> {
	return getAuthServices().stepUp.require(event);
}

/** Who is behind this request, for the query modules that write their own audit entries. */
export function actorFromEvent(event: Pick<RequestEvent, 'locals' | 'getClientAddress'>): Actor {
	return getAuthServices().auditor.actorOf(event);
}

/**
 * Called when the server starts: invites the first admin if ADMIN_EMAIL is set
 * and there is none yet. It logs what it did, without the address, and never
 * throws, because a server that cannot send this mail should still serve.
 */
export async function inviteFirstAdmin(): Promise<void> {
	if (ADMIN_EMAIL === undefined) return;
	try {
		const outcome = await bootstrapFirstAdmin({
			db: getDb(),
			mailer: getMailer(),
			origin: ORIGIN,
			adminEmail: ADMIN_EMAIL,
			now: new Date()
		});
		console.info(JSON.stringify({ level: 'info', event: 'first_admin_bootstrap', outcome }));
	} catch (error) {
		console.error(
			JSON.stringify({
				level: 'error',
				event: 'first_admin_bootstrap_failed',
				reason: error instanceof Error ? error.name : 'unknown'
			})
		);
	}
}
