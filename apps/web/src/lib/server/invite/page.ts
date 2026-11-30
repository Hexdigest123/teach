import { fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { checkDisplayName, isTimeZone, type DisplayNameProblem, type Locale } from '@teach/core';
import { findUserById, type Db } from '@teach/db';
import { isAPIError } from 'better-auth/api';
import { addressOf } from '../auth/client-ip.ts';
import type { AcceptInput, InvitationLookup } from '../auth/invitations.ts';

/** What the page of an invitation link reads of a request. */
export type InviteEvent = Pick<
	RequestEvent,
	'locals' | 'request' | 'url' | 'getClientAddress' | 'setHeaders'
> & { params: { token: string } };

export interface InviteDeps {
	db: Db;
	/** Looks the link up and counts the visit; see createInvitationOpener. */
	open: (token: string, address: string | null, now: Date) => Promise<InvitationLookup>;
	/** Creates the account and starts the session; see createInvitationAcceptor. */
	accept: (event: InviteEvent, input: AcceptInput) => Promise<unknown>;
	/** The language the person is using on the page. */
	locale: () => Locale;
	now?: () => Date;
}

/**
 * What the page shows, and nothing more than it needs. Revoked, used and
 * unknown links are all `invalid`, so that the page tells a guesser nothing.
 */
export type InviteView =
	| { state: 'valid'; email: string; inviter: string | null; expiresAt: string }
	| { state: 'expired' | 'invalid' | 'rate-limited' | 'signed-in' | 'failed' };

const logFailure = (event: string, cause: unknown) =>
	// The reason is the kind of error alone: a message could hold the address of the link.
	console.error(
		JSON.stringify({
			level: 'error',
			event,
			reason: cause instanceof Error ? cause.name : 'unknown'
		})
	);

/**
 * The page of an invitation link. The link is the secret, so the page is never
 * cached and the browser does not pass its address on to another site as a
 * referrer. (`no-referrer` would do more, and would make the browser send
 * `Origin: null` with a form that is posted, which the origin check of
 * SvelteKit refuses.) Someone
 * who is signed in is not shown the invitation at all: it would create another
 * account, and it is not used up for the one they have.
 */
export async function loadInvitation(deps: InviteDeps, event: InviteEvent): Promise<InviteView> {
	event.setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'same-origin' });
	if (event.locals.user !== null) return { state: 'signed-in' };

	try {
		const now = (deps.now ?? (() => new Date()))();
		const lookup = await deps.open(event.params.token, addressOf(event) ?? null, now);
		if (lookup.outcome === 'rate-limited') return { state: 'rate-limited' };
		if (lookup.outcome === 'unknown') return { state: 'invalid' };

		const { invitation } = lookup;
		if (invitation.status === 'expired') return { state: 'expired' };
		if (invitation.status !== 'pending') return { state: 'invalid' };

		const inviter =
			invitation.invitedBy === null ? undefined : await findUserById(deps.db, invitation.invitedBy);
		return {
			state: 'valid',
			email: invitation.email,
			// Someone who has no name yet is not named: the address stays with the admin.
			inviter: inviter === undefined || inviter.name.trim() === '' ? null : inviter.name,
			expiresAt: invitation.expiresAt.toISOString()
		};
	} catch (cause) {
		logFailure('invitation_lookup_failed', cause);
		return { state: 'failed' };
	}
}

/** Why the form did not create the account. The page says it in words. */
export type AcceptProblem =
	| { problem: 'invalid_name'; nameProblem: DisplayNameProblem; name: string }
	| { problem: 'expired' | 'invalid' | 'account_exists' }
	| { problem: 'failed'; name: string };

function refuse(status: number, problem: AcceptProblem) {
	return fail(status, problem);
}

/** The time zone the browser reported, or UTC when it did not or the name is not one. */
function timeZoneOf(value: FormDataEntryValue | null): string {
	return typeof value === 'string' && value.length <= 64 && isTimeZone(value) ? value : 'UTC';
}

/**
 * Creates the account for the link of the page and signs the person in, then
 * leads to the welcome page. A form sent twice makes one account: the second
 * finds the invitation used. Nobody who is signed in uses it up.
 */
export async function acceptAction(deps: InviteDeps, event: InviteEvent) {
	if (event.locals.user !== null) redirect(303, event.url.pathname);

	const data = await event.request.formData();
	const typed = data.get('name');
	const name = typeof typed === 'string' ? typed : '';
	const checked = checkDisplayName(name);
	if (checked.problem !== undefined) {
		return refuse(400, {
			problem: 'invalid_name',
			nameProblem: checked.problem,
			// What was typed comes back so that it can be corrected; the length is bounded.
			name: name.slice(0, 200)
		});
	}

	try {
		await deps.accept(event, {
			token: event.params.token,
			name: checked.name,
			locale: deps.locale(),
			timeZone: timeZoneOf(data.get('timeZone'))
		});
	} catch (cause) {
		const body: unknown = isAPIError(cause) ? cause.body : undefined;
		const code =
			typeof body === 'object' && body !== null && 'code' in body ? String(body.code) : undefined;
		switch (code) {
			case 'INVITATION_EXPIRED':
				return refuse(410, { problem: 'expired' });
			case 'INVITATION_NOT_FOUND':
			case 'INVITATION_ACCEPTED':
			case 'INVITATION_REVOKED':
			case 'VALIDATION_ERROR':
				return refuse(410, { problem: 'invalid' });
			case 'INVITATION_ACCOUNT_EXISTS':
				return refuse(409, { problem: 'account_exists' });
		}
		logFailure('invitation_accept_failed', cause);
		return refuse(500, { problem: 'failed', name: checked.name });
	}
	redirect(303, '/welcome');
}
