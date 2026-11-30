import type { Locale } from '@teach/core';
import {
	createInvitation,
	findPendingInvitation,
	hasAdmin,
	InvitationError,
	revokeInvitation,
	type Db
} from '@teach/db';
import type { Mailer } from '@teach/mail';

export type BootstrapOutcome =
	/** ADMIN_EMAIL is not set. */
	| 'disabled'
	| 'admin-exists'
	/** The invitation sent earlier can still be accepted, so nothing was sent. */
	| 'invitation-pending'
	/** The address has an account that is not an admin's, which an invitation cannot change. */
	| 'account-exists'
	| 'invited'
	/** The mail server did not take the message; the invitation was withdrawn. */
	| 'mail-failed';

export interface BootstrapDeps {
	db: Db;
	mailer: Mailer;
	/** The site's URL, for the link. */
	origin: string;
	/** ADMIN_EMAIL, if set. */
	adminEmail: string | undefined;
	now: Date;
	/** The language of the first message; the person has no account to take it from yet. */
	locale?: Locale;
}

/**
 * Invites the first admin. The server calls this when it starts.
 *
 * With no admin and ADMIN_EMAIL set, it creates an admin invitation for that
 * address, written by the system itself (a null actor), and mails the link.
 * It does so only when there is no pending admin invitation for the address
 * already, so a restart within the seven days of an invitation sends nothing,
 * and the first start after it expired sends a new one. If the mail server
 * refuses the message the invitation is revoked, so that the next start tries
 * again and no link exists that nobody received.
 *
 * Several servers starting at once could each send a mail, and the links of
 * all but the last would be dead; the plan runs one web server.
 */
export async function bootstrapFirstAdmin(deps: BootstrapDeps): Promise<BootstrapOutcome> {
	const { db, mailer, origin, adminEmail, now, locale = 'de' } = deps;
	if (adminEmail === undefined) return 'disabled';
	if (await hasAdmin(db)) return 'admin-exists';

	const pending = await findPendingInvitation(db, adminEmail, now);
	if (pending?.role === 'admin') return 'invitation-pending';

	let created;
	try {
		created = await createInvitation(db, { email: adminEmail, role: 'admin' }, { id: null }, now);
	} catch (error) {
		if (error instanceof InvitationError && error.code === 'account_exists')
			return 'account-exists';
		throw error;
	}

	try {
		await mailer.send({
			to: created.invitation.email,
			kind: 'invitation',
			locale,
			data: {
				inviterName: null,
				link: `${origin}/invite/${created.token}`,
				expiresAt: created.invitation.expiresAt
			}
		});
	} catch {
		await revokeInvitation(db, created.invitation.id, { id: null }, now);
		return 'mail-failed';
	}
	return 'invited';
}
