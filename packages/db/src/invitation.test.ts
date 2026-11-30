import { randomUUID } from 'node:crypto';
import { invitationExpiresAt } from '@teach/core';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	acceptInvitation,
	createInvitation,
	findInvitationByToken,
	findPendingInvitation,
	hashInvitationToken,
	InvitationError,
	listInvitations,
	resendInvitation,
	revokeInvitation,
	type InvitationErrorCode
} from './queries/invitation';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-03-01T12:00:00Z');
const later = (days: number) => new Date(now.getTime() + days * DAY);
/** What accepting needs besides the token. */
const person = { name: 'Ada Lovelace' };

async function codeOf(promise: Promise<unknown>): Promise<InvitationErrorCode> {
	try {
		await promise;
	} catch (error) {
		if (error instanceof InvitationError) return error.code;
		throw error;
	}
	throw new Error('expected an InvitationError');
}

describe('invitations', () => {
	let database: TestDatabase;
	let admin: typeof schema.user.$inferSelect;
	let counter = 0;
	const uniqueEmail = () => `invitee${++counter}@example.org`;

	beforeAll(async () => {
		database = await createTestDatabase();
		const [row] = await database.db
			.insert(schema.user)
			.values({ name: 'Admin', email: 'admin@example.org', emailVerified: true, role: 'admin' })
			.returning();
		if (!row) throw new Error('the admin was not inserted');
		admin = row;
	});
	afterAll(() => database.drop());

	const actor = () => ({ id: admin.id, ipHash: 'hash-of-an-address' });

	async function invite(email = uniqueEmail(), role: 'admin' | 'member' = 'member') {
		return createInvitation(database.db, { email, role }, actor(), now);
	}

	async function auditActions(entityId: string): Promise<string[]> {
		const rows = await database.db
			.select({ action: schema.auditLog.action })
			.from(schema.auditLog)
			.where(eq(schema.auditLog.entityId, entityId))
			.orderBy(schema.auditLog.id);
		return rows.map((row) => row.action);
	}

	describe('createInvitation', () => {
		it('returns a long random URL-safe token and stores only its hash', async () => {
			const { invitation, token } = await invite();

			// 32 random bytes in base64url.
			expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
			const [row] = await database.db
				.select()
				.from(schema.invitation)
				.where(eq(schema.invitation.id, invitation.id));
			expect(row?.tokenHash).toBe(hashInvitationToken(token));
			expect(row?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
			// Nothing in the row, or in the returned record, holds the token.
			expect(JSON.stringify(row)).not.toContain(token);
			expect(JSON.stringify(invitation)).not.toContain(token);
			expect(invitation).not.toHaveProperty('tokenHash');
		});

		it('issues a different token every time', async () => {
			const tokens = new Set(
				await Promise.all([invite(), invite(), invite()].map((p) => p.then((r) => r.token)))
			);
			expect(tokens.size).toBe(3);
		});

		it('stores the normalised address, the role, the inviter and a seven-day expiry', async () => {
			const email = uniqueEmail();
			const { invitation } = await createInvitation(
				database.db,
				{ email: `  ${email.toUpperCase()} `, role: 'admin' },
				actor(),
				now
			);
			expect(invitation).toMatchObject({
				email,
				role: 'admin',
				invitedBy: admin.id,
				status: 'pending',
				acceptedAt: null,
				revokedAt: null
			});
			expect(invitation.expiresAt).toEqual(invitationExpiresAt(now));
			expect(invitation.expiresAt.toISOString()).toBe('2026-03-08T12:00:00.000Z');
		});

		it('keeps a course and a course role', async () => {
			const courseId = randomUUID();
			const { invitation } = await createInvitation(
				database.db,
				{ email: uniqueEmail(), role: 'member', courseId, courseRole: 'learner' },
				actor(),
				now
			);
			expect(invitation).toMatchObject({ courseId, courseRole: 'learner' });
		});

		it('writes an audit entry for the actor, with the address hash and no secrets', async () => {
			const { invitation, token } = await invite();
			const rows = await database.db
				.select()
				.from(schema.auditLog)
				.where(eq(schema.auditLog.entityId, invitation.id));
			expect(rows).toHaveLength(1);
			expect(rows[0]).toMatchObject({
				actorId: admin.id,
				action: 'invitation.create',
				entityType: 'invitation',
				ipHash: 'hash-of-an-address'
			});
			expect(JSON.stringify(rows[0])).not.toContain(token);
			expect(JSON.stringify(rows[0])).not.toContain(invitation.email);
		});

		it('records a null actor for the system itself', async () => {
			const { invitation } = await createInvitation(
				database.db,
				{ email: uniqueEmail(), role: 'admin' },
				{ id: null },
				now
			);
			expect(invitation.invitedBy).toBeNull();
			const rows = await database.db
				.select()
				.from(schema.auditLog)
				.where(eq(schema.auditLog.entityId, invitation.id));
			expect(rows[0]?.actorId).toBeNull();
		});

		it.each(['', 'nobody', 'nobody@', 'nobody@localhost', 'two words@example.org'])(
			'refuses the address %j',
			async (email) => {
				expect(await codeOf(invite(email))).toBe('invalid_email');
			}
		);

		it('refuses an address that has an account, whatever its case', async () => {
			const email = uniqueEmail();
			await database.db.insert(schema.user).values({ name: '', email, emailVerified: true });
			expect(await codeOf(invite(email.toUpperCase()))).toBe('account_exists');
			const rows = await database.db
				.select()
				.from(schema.invitation)
				.where(eq(schema.invitation.email, email));
			expect(rows).toEqual([]);
		});

		describe('for an address that has a pending invitation', () => {
			it('revokes the earlier one, so exactly one link works', async () => {
				const email = uniqueEmail();
				const first = await invite(email);
				const second = await invite(email);

				expect((await findInvitationByToken(database.db, first.token, now))?.status).toBe(
					'revoked'
				);
				expect((await findInvitationByToken(database.db, second.token, now))?.status).toBe(
					'pending'
				);
				expect(await auditActions(first.invitation.id)).toEqual([
					'invitation.create',
					'invitation.revoke'
				]);
				const pending = (await listInvitations(database.db, now)).filter(
					(row) => row.email === email && row.status === 'pending'
				);
				expect(pending.map((row) => row.id)).toEqual([second.invitation.id]);
				expect(await codeOf(acceptInvitation(database.db, first.token, now, person))).toBe(
					'revoked'
				);
			});

			it('replaces an expired one just the same', async () => {
				const email = uniqueEmail();
				const old = await invite(email);
				const after = later(8);
				const fresh = await createInvitation(
					database.db,
					{ email, role: 'member' },
					actor(),
					after
				);

				expect((await findInvitationByToken(database.db, old.token, after))?.status).toBe(
					'revoked'
				);
				expect(fresh.invitation.status).toBe('pending');
			});

			it('leaves exactly one pending invitation when several are created at once', async () => {
				const email = uniqueEmail();
				const results = await Promise.all(Array.from({ length: 6 }, () => invite(email)));

				const rows = await database.db
					.select()
					.from(schema.invitation)
					.where(eq(schema.invitation.email, email));
				expect(rows).toHaveLength(6);
				expect(rows.filter((row) => row.revokedAt === null)).toHaveLength(1);
				const statuses = await Promise.all(
					results.map(
						async ({ token }) => (await findInvitationByToken(database.db, token, now))?.status
					)
				);
				expect(statuses.filter((status) => status === 'pending')).toHaveLength(1);
			});
		});
	});

	describe('findInvitationByToken', () => {
		it('finds the invitation of a token, with its status', async () => {
			const { invitation, token } = await invite();
			expect(await findInvitationByToken(database.db, token, now)).toEqual(invitation);
			expect((await findInvitationByToken(database.db, token, later(7)))?.status).toBe('expired');
		});

		it('finds nothing for a token that was never issued, or for its hash', async () => {
			const { token } = await invite();
			expect(await findInvitationByToken(database.db, `${token}x`, now)).toBeUndefined();
			expect(await findInvitationByToken(database.db, '', now)).toBeUndefined();
			expect(
				await findInvitationByToken(database.db, hashInvitationToken(token), now)
			).toBeUndefined();
		});
	});

	describe('findPendingInvitation', () => {
		it('finds the invitation that can still be accepted, whatever the case of the address', async () => {
			const { invitation } = await invite();
			const found = await findPendingInvitation(database.db, invitation.email.toUpperCase(), now);
			expect(found).toEqual(invitation);
		});

		it('finds nothing for an address without an invitation, or once it expired, was revoked or accepted', async () => {
			expect(
				await findPendingInvitation(database.db, 'nobody.invited@example.org', now)
			).toBeUndefined();

			const expired = await invite();
			expect(
				await findPendingInvitation(database.db, expired.invitation.email, later(8))
			).toBeUndefined();

			const revoked = await invite();
			await revokeInvitation(database.db, revoked.invitation.id, actor(), now);
			expect(
				await findPendingInvitation(database.db, revoked.invitation.email, now)
			).toBeUndefined();

			const accepted = await invite();
			await acceptInvitation(database.db, accepted.token, now, person);
			expect(
				await findPendingInvitation(database.db, accepted.invitation.email, now)
			).toBeUndefined();
		});
	});

	describe('listInvitations', () => {
		it('lists the newest first and never exposes a token hash', async () => {
			const first = await invite();
			const second = await invite();
			const list = await listInvitations(database.db, now);
			const ids = list.map((row) => row.id);
			expect(ids.indexOf(second.invitation.id)).toBeLessThan(ids.indexOf(first.invitation.id));
			for (const row of list) expect(row).not.toHaveProperty('tokenHash');
		});

		it('computes the status at the given time and honours the limit', async () => {
			const { invitation } = await invite();
			const [newest] = await listInvitations(database.db, later(30), 1);
			expect(newest?.id).toBe(invitation.id);
			expect(newest?.status).toBe('expired');
			expect(await listInvitations(database.db, now, 2)).toHaveLength(2);
		});
	});

	describe('revokeInvitation', () => {
		it('kills the link and writes an audit entry', async () => {
			const { invitation, token } = await invite();
			const revoked = await revokeInvitation(database.db, invitation.id, actor(), later(1));
			expect(revoked).toMatchObject({ status: 'revoked', revokedAt: later(1) });
			expect(await codeOf(acceptInvitation(database.db, token, later(1), person))).toBe('revoked');
			expect(await auditActions(invitation.id)).toEqual(['invitation.create', 'invitation.revoke']);
		});

		it('is idempotent: a second call changes and writes nothing', async () => {
			const { invitation } = await invite();
			await revokeInvitation(database.db, invitation.id, actor(), later(1));
			const again = await revokeInvitation(database.db, invitation.id, actor(), later(2));
			expect(again.revokedAt).toEqual(later(1));
			expect(await auditActions(invitation.id)).toEqual(['invitation.create', 'invitation.revoke']);
		});

		it('refuses an invitation that was accepted, and one that does not exist', async () => {
			const { invitation, token } = await invite();
			await acceptInvitation(database.db, token, now, person);
			expect(await codeOf(revokeInvitation(database.db, invitation.id, actor(), now))).toBe(
				'accepted'
			);
			expect(await codeOf(revokeInvitation(database.db, randomUUID(), actor(), now))).toBe(
				'not_found'
			);
		});
	});

	describe('resendInvitation', () => {
		it('issues a new token and a new expiry, and the old token is dead', async () => {
			const { invitation, token } = await invite();
			const sent = later(5);
			const resent = await resendInvitation(database.db, invitation.id, actor(), sent);

			expect(resent.token).not.toBe(token);
			expect(resent.invitation.expiresAt).toEqual(invitationExpiresAt(sent));
			expect(await findInvitationByToken(database.db, token, sent)).toBeUndefined();
			expect(await codeOf(acceptInvitation(database.db, token, sent, person))).toBe('not_found');
			expect((await findInvitationByToken(database.db, resent.token, sent))?.status).toBe(
				'pending'
			);
			const [row] = await database.db
				.select()
				.from(schema.invitation)
				.where(eq(schema.invitation.id, invitation.id));
			expect(row?.tokenHash).toBe(hashInvitationToken(resent.token));
			expect(await auditActions(invitation.id)).toEqual(['invitation.create', 'invitation.resend']);
		});

		it('revives an expired invitation', async () => {
			const { invitation } = await invite();
			const after = later(10);
			expect(
				(await listInvitations(database.db, after)).find((r) => r.id === invitation.id)?.status
			).toBe('expired');
			const resent = await resendInvitation(database.db, invitation.id, actor(), after);
			expect(resent.invitation.status).toBe('pending');
			await expect(
				acceptInvitation(database.db, resent.token, after, person)
			).resolves.toBeDefined();
		});

		it('refuses a revoked invitation, an accepted one and one that does not exist', async () => {
			const revoked = await invite();
			await revokeInvitation(database.db, revoked.invitation.id, actor(), now);
			expect(await codeOf(resendInvitation(database.db, revoked.invitation.id, actor(), now))).toBe(
				'revoked'
			);

			const accepted = await invite();
			await acceptInvitation(database.db, accepted.token, now, person);
			expect(
				await codeOf(resendInvitation(database.db, accepted.invitation.id, actor(), now))
			).toBe('accepted');
			expect(await codeOf(resendInvitation(database.db, randomUUID(), actor(), now))).toBe(
				'not_found'
			);
		});
	});

	describe('acceptInvitation', () => {
		it('creates a verified user with the invited role and marks the invitation accepted', async () => {
			const { invitation, token } = await invite(uniqueEmail(), 'admin');
			const accepted = await acceptInvitation(database.db, token, later(1), {
				...person,
				ipHash: 'abc'
			});

			expect(accepted.user).toMatchObject({
				email: invitation.email,
				emailVerified: true,
				role: 'admin',
				name: 'Ada Lovelace',
				locale: 'de',
				timeZone: 'UTC'
			});
			expect(accepted.invitation).toMatchObject({ status: 'accepted', acceptedAt: later(1) });
			const [user] = await database.db
				.select()
				.from(schema.user)
				.where(eq(schema.user.email, invitation.email));
			expect(user?.id).toBe(accepted.user.id);
		});

		it('creates a member for a member invitation, and takes the language and time zone given', async () => {
			const { token } = await invite();
			const { user } = await acceptInvitation(database.db, token, now, {
				...person,
				locale: 'en',
				timeZone: 'Europe/Berlin'
			});
			expect(user).toMatchObject({ role: 'member', locale: 'en', timeZone: 'Europe/Berlin' });
		});

		it('writes one audit entry, for the new user as the actor', async () => {
			const { invitation, token } = await invite();
			const { user } = await acceptInvitation(database.db, token, now, {
				...person,
				ipHash: 'abc'
			});
			const rows = await database.db
				.select()
				.from(schema.auditLog)
				.where(eq(schema.auditLog.action, 'invitation.accept'));
			const entry = rows.find((row) => row.entityId === invitation.id);
			expect(entry).toMatchObject({ actorId: user.id, ipHash: 'abc', entityType: 'invitation' });
			expect(JSON.stringify(entry)).not.toContain(token);
		});

		it('stores the name trimmed and normalised, and keeps it out of the audit entry', async () => {
			const { invitation, token } = await invite();
			const { user } = await acceptInvitation(database.db, token, now, {
				name: '  Zoe\u0308 Lovelace-Schu\u0308tz  '
			});
			expect(user.name).toBe('Zo\u00eb Lovelace-Sch\u00fctz');

			const rows = await database.db
				.select()
				.from(schema.auditLog)
				.where(eq(schema.auditLog.action, 'invitation.accept'));
			const entry = rows.find((row) => row.entityId === invitation.id);
			expect(entry?.detail).toMatchObject({ named: true });
			// Neither the name nor anything about its length is written down.
			expect(JSON.stringify(entry)).not.toContain('Lovelace');
			expect(JSON.stringify(entry)).not.toContain('Zo');
			expect(JSON.stringify(entry)).not.toMatch(/length|chars/i);
		});

		it.each([
			['no name', ''],
			['only space', '   '],
			['a line break in it', 'Ada\nLovelace'],
			['more than sixty characters', 'a'.repeat(61)]
		])('refuses %s and leaves the invitation as it was', async (_, name) => {
			const { invitation, token } = await invite();
			await expect(acceptInvitation(database.db, token, now, { name })).rejects.toThrow(RangeError);
			expect((await findInvitationByToken(database.db, token, now))?.status).toBe('pending');
			const users = await database.db
				.select()
				.from(schema.user)
				.where(eq(schema.user.email, invitation.email));
			expect(users).toEqual([]);
			await expect(acceptInvitation(database.db, token, now, person)).resolves.toBeDefined();
		});

		it('can be used once', async () => {
			const { token } = await invite();
			await acceptInvitation(database.db, token, now, person);
			expect(await codeOf(acceptInvitation(database.db, token, now, person))).toBe('accepted');
		});

		it('is bound to the address it was written for', async () => {
			const first = await invite();
			const second = await invite();
			const { user } = await acceptInvitation(database.db, first.token, now, person);
			expect(user.email).toBe(first.invitation.email);
			expect(user.email).not.toBe(second.invitation.email);
		});

		it('refuses an expired invitation from the instant it expires, and changes nothing', async () => {
			const { invitation, token } = await invite();
			const expiry = invitation.expiresAt;
			await expect(
				acceptInvitation(database.db, token, new Date(expiry.getTime() - 1), person)
			).resolves.toBeDefined();

			const other = await invite();
			expect(
				await codeOf(acceptInvitation(database.db, other.token, other.invitation.expiresAt, person))
			).toBe('expired');
			const users = await database.db
				.select()
				.from(schema.user)
				.where(eq(schema.user.email, other.invitation.email));
			expect(users).toEqual([]);
		});

		it('refuses an unknown token', async () => {
			expect(await codeOf(acceptInvitation(database.db, 'not-a-token', now, person))).toBe(
				'not_found'
			);
		});

		it('changes nothing when the address got an account in the meantime', async () => {
			const { invitation, token } = await invite();
			await database.db
				.insert(schema.user)
				.values({ name: '', email: invitation.email, emailVerified: true });

			expect(await codeOf(acceptInvitation(database.db, token, now, person))).toBe(
				'account_exists'
			);
			const found = await findInvitationByToken(database.db, token, now);
			expect(found?.status).toBe('pending');
			expect(await auditActions(invitation.id)).toEqual(['invitation.create']);
		});

		it('produces exactly one user when many accept at once', async () => {
			const { invitation, token } = await invite();
			const results = await Promise.allSettled(
				Array.from({ length: 12 }, () => acceptInvitation(database.db, token, now, person))
			);

			expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
			const refusals = results.filter((result) => result.status === 'rejected');
			expect(refusals).toHaveLength(11);
			for (const refusal of refusals) {
				expect(refusal.reason).toBeInstanceOf(InvitationError);
				expect((refusal.reason as InvitationError).code).toBe('accepted');
			}
			const users = await database.db
				.select()
				.from(schema.user)
				.where(eq(schema.user.email, invitation.email));
			expect(users).toHaveLength(1);
			expect(
				(await auditActions(invitation.id)).filter((action) => action === 'invitation.accept')
			).toHaveLength(1);
		});

		it('produces no user when accepting and revoking race, and a consistent state either way', async () => {
			const { invitation, token } = await invite();
			const [accept, revoke] = await Promise.allSettled([
				acceptInvitation(database.db, token, now, person),
				revokeInvitation(database.db, invitation.id, actor(), now)
			]);
			const [row] = await database.db
				.select()
				.from(schema.invitation)
				.where(eq(schema.invitation.id, invitation.id));
			const users = await database.db
				.select()
				.from(schema.user)
				.where(sql`${schema.user.email} = ${invitation.email}`);
			if (accept.status === 'fulfilled') {
				expect(revoke.status).toBe('rejected');
				expect(users).toHaveLength(1);
				expect(row?.revokedAt).toBeNull();
			} else {
				expect(users).toHaveLength(0);
				expect(row?.acceptedAt).toBeNull();
			}
		});
	});
});
