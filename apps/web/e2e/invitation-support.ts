import { createInvitation, findInvitationByToken } from '@teach/db';
import { openDatabase, uniqueEmail } from './admin-support.ts';

// Helpers for the browser tests of the invitation link. The invitation is made
// in the database that the server uses, with the query the admin's page calls;
// the journey that starts in the admin's page makes its own through the page.

export interface NewInvitation {
	id: string;
	email: string;
	token: string;
	/** The path of the link, which is what a browser is sent to. */
	path: string;
}

/** An invitation for an address of its own, optionally already expired or withdrawn. */
export async function newInvitation(
	options: { expired?: boolean; revoked?: boolean; invitedBy?: string } = {}
): Promise<NewInvitation> {
	const handle = openDatabase();
	try {
		const email = uniqueEmail('invitee');
		const { invitation, token } = await createInvitation(
			handle.db,
			{ email, role: 'member' },
			{ id: options.invitedBy ?? null },
			new Date()
		);
		if (options.expired) {
			await handle.pool.query(
				"update invitation set expires_at = now() - interval '1 minute' where id = $1",
				[invitation.id]
			);
		}
		if (options.revoked) {
			await handle.pool.query('update invitation set revoked_at = now() where id = $1', [
				invitation.id
			]);
		}
		return { id: invitation.id, email, token, path: `/invite/${token}` };
	} finally {
		await handle.close();
	}
}

/** Lets an invitation run out now, as if its seven days had passed. */
export async function expireInvitation(id: string): Promise<void> {
	const handle = openDatabase();
	try {
		await handle.pool.query(
			"update invitation set expires_at = now() - interval '1 minute' where id = $1",
			[id]
		);
	} finally {
		await handle.close();
	}
}

/** What the database holds about an invitation: pending, accepted, revoked or expired. */
export async function invitationStatus(token: string): Promise<string | undefined> {
	const handle = openDatabase();
	try {
		return (await findInvitationByToken(handle.db, token, new Date()))?.status;
	} finally {
		await handle.close();
	}
}

export interface AccountRow {
	id: string;
	name: string;
	locale: string;
	time_zone: string;
	email_verified: boolean;
	role: string;
}

/** The account of an address, if there is one, with the audit entries it made and the names of its passkeys. */
export async function accountOf(email: string): Promise<{
	account: AccountRow | undefined;
	audit: { action: string; detail: unknown }[];
	passkeys: string[];
}> {
	const handle = openDatabase();
	try {
		const { rows } = await handle.pool.query<AccountRow>(
			'select id, name, locale, time_zone, email_verified, role from "user" where email = $1',
			[email]
		);
		const account = rows[0];
		if (account === undefined) return { account, audit: [], passkeys: [] };
		const audit = await handle.pool.query<{ action: string; detail: unknown }>(
			'select action, detail from audit_log where actor_id = $1 order by id',
			[account.id]
		);
		const passkeys = await handle.pool.query<{ name: string | null }>(
			'select name from passkey where user_id = $1 order by id',
			[account.id]
		);
		return { account, audit: audit.rows, passkeys: passkeys.rows.map((row) => row.name ?? '') };
	} finally {
		await handle.close();
	}
}
