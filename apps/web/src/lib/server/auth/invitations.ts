import { findInvitationByToken, type Db, type InvitationRecord } from '@teach/db';
import { rateLimits, type Limiter } from './rate-limit.ts';

export type InvitationLookup =
	| { outcome: 'rate-limited' }
	| { outcome: 'unknown' }
	| { outcome: 'found'; invitation: InvitationRecord };

export interface InvitationOpenerDeps {
	db: Db;
	limiter: Limiter;
	/** A keyed hash, so that no address is written to Redis. */
	hashKey: (value: string) => string;
}

/**
 * What the page of an invitation link calls first. Every visit counts against
 * the address of the client, ten an hour, whether or not the token is good, so
 * links cannot be tried at speed. The page shows `found` with its status
 * (pending, expired, revoked or accepted) and says nothing more for `unknown`.
 *
 * Accepting the invitation is `auth.api.acceptInvitation`, which is not limited
 * here: it needs the token and the token has 256 bits.
 */
export function createInvitationOpener({ db, limiter, hashKey }: InvitationOpenerDeps) {
	return async function openInvitation(
		token: string,
		address: string | null,
		now: Date
	): Promise<InvitationLookup> {
		// A client whose address is unknown shares one counter with the others.
		const allowed = await limiter.allow(
			`invitation-open:${hashKey(address ?? 'unknown')}`,
			rateLimits.invitationOpenPerIp
		);
		if (!allowed) return { outcome: 'rate-limited' };
		const invitation = await findInvitationByToken(db, token, now);
		return invitation === undefined ? { outcome: 'unknown' } : { outcome: 'found', invitation };
	};
}
