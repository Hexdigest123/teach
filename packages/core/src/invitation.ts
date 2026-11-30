/** An invitation stays valid for this many days after it was created or sent again. */
export const INVITATION_VALID_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The form in which addresses are stored and compared. */
export function normaliseEmail(email: string): string {
	return email.trim().toLowerCase();
}

/**
 * Whether the address, already normalised, has a local part and a host with a
 * dot. This is the shape Better Auth accepts for email codes, so an invitation
 * for anything else could never be used to sign in later.
 */
export function isEmailAddress(email: string): boolean {
	return email.length <= 254 && /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/.test(email);
}

export function invitationExpiresAt(now: Date): Date {
	return new Date(now.getTime() + INVITATION_VALID_DAYS * DAY_MS);
}

export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';

export interface InvitationDates {
	expiresAt: Date;
	acceptedAt: Date | null;
	revokedAt: Date | null;
}

/**
 * Accepted and revoked win over expired, because they say what happened to the
 * invitation; an invitation expires at the instant in `expiresAt`.
 */
export function invitationStatus(invitation: InvitationDates, now: Date): InvitationStatus {
	if (invitation.acceptedAt !== null) return 'accepted';
	if (invitation.revokedAt !== null) return 'revoked';
	return now.getTime() >= invitation.expiresAt.getTime() ? 'expired' : 'pending';
}
