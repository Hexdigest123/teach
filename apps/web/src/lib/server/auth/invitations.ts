import type { RequestEvent } from '@sveltejs/kit';
import type { Locale } from '@teach/core';
import { findInvitationByToken, type Db, type InvitationRecord } from '@teach/db';
import { addressOf, clientIp, headersWithClientIp } from './client-ip.ts';
import type { Auth } from './config.ts';
import { rateLimits, type Limiter } from './rate-limit.ts';
import type { SecurityEvents } from './security-events.ts';

export type InvitationLookup =
	| { outcome: 'rate-limited' }
	| { outcome: 'unknown' }
	| { outcome: 'found'; invitation: InvitationRecord };

export interface InvitationOpenerDeps {
	db: Db;
	limiter: Limiter;
	/** A keyed hash, so that no address is written to Redis. */
	hashKey: (value: string) => string;
	/** Told when a visit is refused, so that the audit log has it once for the window. */
	events: SecurityEvents;
}

/**
 * What the page of an invitation link calls first. Every visit counts against
 * the address of the client (its network, for IPv6), ten an hour, whether or not
 * the token is good, so links cannot be tried at speed. The page shows `found` with its status
 * (pending, expired, revoked or accepted) and says nothing more for `unknown`.
 *
 * Accepting the invitation is `auth.api.acceptInvitation`, which is not limited
 * here: it needs the token and the token has 256 bits.
 */
export function createInvitationOpener({ db, limiter, hashKey, events }: InvitationOpenerDeps) {
	return async function openInvitation(
		token: string,
		address: string | null,
		now: Date
	): Promise<InvitationLookup> {
		// A client whose address is unknown shares one counter with the others. An IPv6 address
		// counts as its /64 network, as it does in the limits of Better Auth, because one person
		// holds a whole network and could otherwise use a new address for every visit.
		const network =
			address === null ? null : (clientIp(headersWithClientIp(new Headers(), address)) ?? address);
		const counter = `invitation-open:${hashKey(network ?? 'unknown')}`;
		const allowed = await limiter.allow(counter, rateLimits.invitationOpenPerIp);
		if (!allowed) {
			await events.rateLimited({
				limiter: 'invitation_link',
				counter,
				...rateLimits.invitationOpenPerIp,
				address
			});
			return { outcome: 'rate-limited' };
		}
		const invitation = await findInvitationByToken(db, token, now);
		return invitation === undefined ? { outcome: 'unknown' } : { outcome: 'found', invitation };
	};
}

export interface AcceptInput {
	token: string;
	/** What the person is called, as typed: 1 to 60 characters; see normaliseDisplayName. */
	name: string;
	/** The language the person uses on the site. */
	locale?: Locale;
	timeZone?: string;
}

/**
 * What the form of an invitation link calls to accept it: the account is
 * created, a session starts, and the cookie is set on the response of the
 * request. A refusal is an APIError whose `body.code` is one of
 * INVITATION_NOT_FOUND, INVITATION_ACCEPTED, INVITATION_REVOKED,
 * INVITATION_EXPIRED and INVITATION_ACCOUNT_EXISTS.
 *
 * The address that goes into the audit entry is the one the server saw, and
 * never one that the request claims for itself.
 */
export function createInvitationAcceptor(auth: Auth) {
	return function acceptInvitation(
		event: Pick<RequestEvent, 'request' | 'getClientAddress'>,
		input: AcceptInput
	) {
		return auth.api.acceptInvitation({
			body: input,
			headers: headersWithClientIp(event.request.headers, addressOf(event))
		});
	};
}
