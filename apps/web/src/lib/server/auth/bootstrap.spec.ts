import { findInvitationByToken, hashInvitationToken, schema } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bootstrapFirstAdmin, type BootstrapDeps } from './bootstrap.ts';
import { recordingMailer, type RecordingMailer } from './testing.ts';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-03-01T12:00:00Z');
const origin = 'https://teach.example.org';

describe('the bootstrap of the first admin', () => {
	let database: TestDatabase;
	let mailer: RecordingMailer;
	let counter = 0;
	let adminEmail: string;

	// A database of its own for each test: whether an admin exists is what they decide on.
	beforeEach(async () => {
		database = await createTestDatabase();
		mailer = recordingMailer();
		adminEmail = `first.admin.${++counter}@example.org`;
	});
	afterEach(() => database.drop());

	const bootstrap = (overrides: Partial<BootstrapDeps> = {}) =>
		bootstrapFirstAdmin({ db: database.db, mailer, origin, adminEmail, now, ...overrides });

	async function invitations(email: string) {
		const { rows } = await database.pool.query<{
			id: string;
			role: string;
			invited_by: string | null;
			revoked_at: Date | null;
			accepted_at: Date | null;
		}>(
			'select id, role, invited_by, revoked_at, accepted_at from invitation where email = $1 order by id',
			[email]
		);
		return rows;
	}

	async function audit(entityId: string): Promise<{ action: string; actor_id: string | null }[]> {
		const { rows } = await database.pool.query<{ action: string; actor_id: string | null }>(
			'select action, actor_id from audit_log where entity_id = $1 order by id',
			[entityId]
		);
		return rows;
	}

	it('does nothing without ADMIN_EMAIL', async () => {
		expect(await bootstrap({ adminEmail: undefined })).toBe('disabled');
		expect(mailer.sent).toEqual([]);
	});

	it('invites the address as an admin, from the system, and mails the link once', async () => {
		expect(await bootstrap()).toBe('invited');

		const [row, ...rest] = await invitations(adminEmail);
		expect(rest).toEqual([]);
		expect(row).toMatchObject({ role: 'admin', invited_by: null, revoked_at: null });
		// The system wrote it, so the audit entry has no actor.
		expect(await audit(row?.id ?? '')).toEqual([{ action: 'invitation.create', actor_id: null }]);

		expect(mailer.sent).toHaveLength(1);
		const [message] = mailer.sent;
		expect(message).toMatchObject({ kind: 'invitation', to: adminEmail, locale: 'de' });
		const data = message?.data as { link: string; inviterName: string | null; expiresAt: Date };
		expect(data.inviterName).toBeNull();
		expect(data.expiresAt).toEqual(new Date(now.getTime() + 7 * DAY));
		// The link carries a token that opens exactly this invitation.
		const token = data.link.slice(`${origin}/invite/`.length);
		expect(data.link).toBe(`${origin}/invite/${token}`);
		const found = await findInvitationByToken(database.db, token, now);
		expect(found).toMatchObject({ id: row?.id, role: 'admin', status: 'pending' });
		const stored = await database.pool.query<{ token_hash: string }>(
			'select token_hash from invitation where id = $1',
			[row?.id]
		);
		expect(stored.rows[0]?.token_hash).toBe(hashInvitationToken(token));
	});

	it('writes the address in lower case', async () => {
		const email = `Mixed.Case.${++counter}@Example.org`;
		expect(await bootstrap({ adminEmail: email })).toBe('invited');
		expect(await invitations(email.toLowerCase())).toHaveLength(1);
	});

	it('does not send another while the invitation can still be used', async () => {
		expect(await bootstrap()).toBe('invited');
		expect(await bootstrap({ now: new Date(now.getTime() + 3 * DAY) })).toBe('invitation-pending');
		expect(await bootstrap({ now: new Date(now.getTime() + 6 * DAY) })).toBe('invitation-pending');
		expect(mailer.sent).toHaveLength(1);
		expect(await invitations(adminEmail)).toHaveLength(1);
	});

	it('sends a new one at the first start after the old one expired, and only the new one works', async () => {
		await bootstrap();
		const later = new Date(now.getTime() + 8 * DAY);
		expect(await bootstrap({ now: later })).toBe('invited');

		expect(mailer.sent).toHaveLength(2);
		const rows = await invitations(adminEmail);
		expect(rows).toHaveLength(2);
		expect(rows.filter((row) => row.revoked_at === null)).toHaveLength(1);
		const [first, second] = mailer.sent.map(
			(message) => (message.data as { link: string }).link.split('/').pop() ?? ''
		);
		expect((await findInvitationByToken(database.db, first ?? '', later))?.status).toBe('revoked');
		expect((await findInvitationByToken(database.db, second ?? '', later))?.status).toBe('pending');
	});

	it('does nothing once an admin exists', async () => {
		await database.db
			.insert(schema.user)
			.values({ name: 'Admin', email: `already.${++counter}@example.org`, role: 'admin' });
		expect(await bootstrap()).toBe('admin-exists');
		expect(mailer.sent).toEqual([]);
		expect(await invitations(adminEmail)).toEqual([]);
	});

	it('withdraws the invitation when the mail is not accepted, so that the next start tries again', async () => {
		mailer.failNext(new Error('the mail server is down'));
		expect(await bootstrap()).toBe('mail-failed');

		const [row, ...rest] = await invitations(adminEmail);
		expect(rest).toEqual([]);
		expect(row?.revoked_at).not.toBeNull();
		expect(await audit(row?.id ?? '')).toEqual([
			{ action: 'invitation.create', actor_id: null },
			{ action: 'invitation.revoke', actor_id: null }
		]);

		expect(await bootstrap()).toBe('invited');
		expect(mailer.sent).toHaveLength(1);
	});

	it('leaves an address that has an account but is no admin alone', async () => {
		await database.db.insert(schema.user).values({ name: '', email: adminEmail });
		expect(await bootstrap()).toBe('account-exists');
		expect(mailer.sent).toEqual([]);
	});

	it('replaces a pending invitation as a member with one as an admin', async () => {
		const { createInvitation } = await import('@teach/db');
		const earlier = await createInvitation(
			database.db,
			{ email: adminEmail, role: 'member' },
			{ id: null },
			now
		);
		expect(await bootstrap()).toBe('invited');
		expect((await findInvitationByToken(database.db, earlier.token, now))?.status).toBe('revoked');
		const rows = await invitations(adminEmail);
		expect(rows.filter((row) => row.revoked_at === null).map((row) => row.role)).toEqual(['admin']);
	});

	it('lets the first admin accept, and then does nothing at the next start', async () => {
		await bootstrap();
		const link = (mailer.sent[0]?.data as { link: string }).link;
		const { acceptInvitation } = await import('@teach/db');
		const { user } = await acceptInvitation(database.db, link.split('/').pop() ?? '', now, {
			name: 'First Admin'
		});
		expect(user).toMatchObject({ email: adminEmail, role: 'admin', emailVerified: true });

		expect(await bootstrap()).toBe('admin-exists');
		expect(mailer.sent).toHaveLength(1);
	});
});
