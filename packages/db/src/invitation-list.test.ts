import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	acceptInvitation,
	countPendingInvitations,
	createInvitation,
	listInvitationPage,
	revokeInvitation,
	type InvitationListItem
} from './queries/invitation';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-03-01T12:00:00Z');
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);
const person = { name: 'Ada Lovelace' };

describe('the invitation table of the admin', () => {
	let database: TestDatabase;
	let admin: typeof schema.user.$inferSelect;
	let counter = 0;
	const uniqueEmail = (name = 'invitee') => `${name}${++counter}@example.org`;

	beforeAll(async () => {
		database = await createTestDatabase();
		const [row] = await database.db
			.insert(schema.user)
			.values({ name: 'Ada Admin', email: 'ada@example.org', emailVerified: true, role: 'admin' })
			.returning();
		if (!row) throw new Error('the admin was not inserted');
		admin = row;
	});
	afterAll(() => database.drop());

	const actor = () => ({ id: admin.id });
	const invite = (email = uniqueEmail(), at = now) =>
		createInvitation(database.db, { email, role: 'member' }, actor(), at);
	const emails = (items: InvitationListItem[]) => items.map((item) => item.email);

	/** An address that only this test uses, so that tests filter on it and ignore the others. */
	const unique = () => `zq${Date.now().toString(36)}${++counter}`;

	describe('the states', () => {
		it('filters by each state and tells them apart at the moment asked', async () => {
			const tag = unique();
			const pending = await invite(`${tag}-pending@example.org`);
			const expired = await invite(`${tag}-expired@example.org`, daysAgo(10));
			const revoked = await invite(`${tag}-revoked@example.org`);
			await revokeInvitation(database.db, revoked.invitation.id, actor(), now);
			const accepted = await invite(`${tag}-accepted@example.org`);
			await acceptInvitation(database.db, accepted.token, now, person);
			// Revoked and expired at once is revoked: what happened wins.
			const both = await invite(`${tag}-both@example.org`, daysAgo(10));
			await revokeInvitation(database.db, both.invitation.id, actor(), now);

			const of = async (status: 'pending' | 'accepted' | 'expired' | 'revoked') =>
				emails((await listInvitationPage(database.db, { status, search: tag }, now)).items).sort();

			expect(await of('pending')).toEqual([pending.invitation.email]);
			expect(await of('expired')).toEqual([expired.invitation.email]);
			expect(await of('accepted')).toEqual([accepted.invitation.email]);
			expect(await of('revoked')).toEqual([both.invitation.email, revoked.invitation.email].sort());

			const all = await listInvitationPage(database.db, { search: tag }, now);
			expect(all.items.map((item) => [item.email.slice(tag.length + 1), item.status])).toEqual([
				['both@example.org', 'revoked'],
				['accepted@example.org', 'accepted'],
				['revoked@example.org', 'revoked'],
				['expired@example.org', 'expired'],
				['pending@example.org', 'pending']
			]);
		});

		it('moves an invitation from pending to expired at the instant it expires', async () => {
			const tag = unique();
			const { invitation } = await invite(`${tag}@example.org`);
			const before = new Date(invitation.expiresAt.getTime() - 1);
			const at = invitation.expiresAt;
			const statusAt = async (moment: Date, status: 'pending' | 'expired') =>
				emails((await listInvitationPage(database.db, { status, search: tag }, moment)).items);

			expect(await statusAt(before, 'pending')).toEqual([invitation.email]);
			expect(await statusAt(before, 'expired')).toEqual([]);
			expect(await statusAt(at, 'pending')).toEqual([]);
			expect(await statusAt(at, 'expired')).toEqual([invitation.email]);
		});
	});

	describe('the search', () => {
		it('finds part of an address in any case and trims the text', async () => {
			const tag = unique();
			await invite(`Lena.${tag}@Example.org`);
			await invite(`other.${tag}@example.org`);

			const found = await listInvitationPage(
				database.db,
				{ search: `  LENA.${tag.toUpperCase()}` },
				now
			);
			expect(emails(found.items)).toEqual([`lena.${tag}@example.org`]);
			const byDomain = await listInvitationPage(database.db, { search: `${tag}@EXAMPLE` }, now);
			expect(byDomain.items).toHaveLength(2);
		});

		it('takes % and _ and \\ literally', async () => {
			const tag = unique();
			await invite(`${tag}_a@example.org`);
			await invite(`${tag}xa@example.org`);
			await invite(`${tag}%@example.org`);

			const underscore = await listInvitationPage(database.db, { search: `${tag}_a` }, now);
			expect(emails(underscore.items)).toEqual([`${tag}_a@example.org`]);
			const percent = await listInvitationPage(database.db, { search: `${tag}%` }, now);
			expect(emails(percent.items)).toEqual([`${tag}%@example.org`]);
			const backslash = await listInvitationPage(database.db, { search: `${tag}\\` }, now);
			expect(backslash.items).toEqual([]);
			const wild = await listInvitationPage(database.db, { search: '%' }, now);
			expect(wild.items.every((item) => item.email.includes('%'))).toBe(true);
		});

		it('does not read the text as SQL', async () => {
			const result = await listInvitationPage(
				database.db,
				{ search: "'; drop table invitation; --" },
				now
			);
			expect(result.items).toEqual([]);
			expect((await listInvitationPage(database.db, {}, now)).items.length).toBeGreaterThan(0);
		});

		it('combines with the state', async () => {
			const tag = unique();
			await invite(`${tag}-a@example.org`);
			const expired = await invite(`${tag}-b@example.org`, daysAgo(10));
			const result = await listInvitationPage(database.db, { search: tag, status: 'expired' }, now);
			expect(emails(result.items)).toEqual([expired.invitation.email]);
		});
	});

	describe('the pages', () => {
		it('run newest first with a cursor, cover every row once and end with no cursor', async () => {
			const tag = unique();
			const created = [];
			for (let index = 0; index < 7; index += 1) {
				created.push(await invite(`${tag}-${index}@example.org`));
			}
			const expected = created.map((entry) => entry.invitation.email).reverse();

			const seen: string[] = [];
			let cursor: string | undefined;
			let pages = 0;
			do {
				const page = await listInvitationPage(database.db, { search: tag, limit: 3, cursor }, now);
				seen.push(...emails(page.items));
				cursor = page.nextCursor ?? undefined;
				pages += 1;
			} while (cursor !== undefined);

			expect(seen).toEqual(expected);
			expect(pages).toBe(3);
		});

		it('has no next page when the last page is exactly full', async () => {
			const tag = unique();
			await invite(`${tag}-0@example.org`);
			await invite(`${tag}-1@example.org`);
			const page = await listInvitationPage(database.db, { search: tag, limit: 2 }, now);
			expect(page.items).toHaveLength(2);
			expect(page.nextCursor).toBeNull();
		});

		it('stays stable while invitations are added at the top', async () => {
			const tag = unique();
			for (let index = 0; index < 4; index += 1) await invite(`${tag}-${index}@example.org`);

			const first = await listInvitationPage(database.db, { search: tag, limit: 2 }, now);
			await invite(`${tag}-new1@example.org`);
			await invite(`${tag}-new2@example.org`);
			const second = await listInvitationPage(
				database.db,
				{ search: tag, limit: 2, cursor: first.nextCursor ?? undefined },
				now
			);

			expect(emails(first.items)).toEqual([`${tag}-3@example.org`, `${tag}-2@example.org`]);
			expect(emails(second.items)).toEqual([`${tag}-1@example.org`, `${tag}-0@example.org`]);
		});

		it('gives the first page for a cursor that is not an identifier', async () => {
			const first = await listInvitationPage(database.db, { limit: 2 }, now);
			const odd = await listInvitationPage(
				database.db,
				{ limit: 2, cursor: "not-a-uuid'; select 1" },
				now
			);
			expect(emails(odd.items)).toEqual(emails(first.items));
		});
	});

	describe('who invited', () => {
		it('names the admin, and is empty for the system', async () => {
			const tag = unique();
			await invite(`${tag}-admin@example.org`);
			await createInvitation(
				database.db,
				{ email: `${tag}-system@example.org`, role: 'admin' },
				{ id: null },
				now
			);

			const { items } = await listInvitationPage(database.db, { search: tag }, now);
			const byAdmin = items.find((item) => item.email.includes('-admin'));
			const bySystem = items.find((item) => item.email.includes('-system'));
			expect(byAdmin?.inviter).toEqual({
				id: admin.id,
				name: 'Ada Admin',
				email: 'ada@example.org'
			});
			expect(bySystem?.inviter).toBeNull();
		});

		it('is empty once the account of the inviter is gone', async () => {
			const tag = unique();
			const [gone] = await database.db
				.insert(schema.user)
				.values({ name: 'Gone', email: `${tag}-gone@example.org`, emailVerified: true })
				.returning();
			if (!gone) throw new Error('the user was not inserted');
			await createInvitation(
				database.db,
				{ email: `${tag}@example.org`, role: 'member' },
				{ id: gone.id },
				now
			);
			await database.db.delete(schema.user).where(eq(schema.user.id, gone.id));

			const { items } = await listInvitationPage(database.db, { search: `${tag}@` }, now);
			expect(items).toHaveLength(1);
			expect(items[0]?.inviter).toBeNull();
		});
	});

	it('never carries the hash of a token', async () => {
		const tag = unique();
		const { token } = await invite(`${tag}@example.org`);
		const { items } = await listInvitationPage(database.db, { search: tag }, now);
		const text = JSON.stringify(items);
		expect(text).not.toContain(token);
		expect(text.toLowerCase()).not.toContain('tokenhash');
		expect(text).not.toContain('token_hash');
		expect(items[0] && Object.keys(items[0])).not.toContain('tokenHash');
	});
});

describe('counting the invitations that can still be accepted', () => {
	let database: TestDatabase;

	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	const invite = (email: string, at = now) =>
		createInvitation(database.db, { email, role: 'member' }, { id: null }, at);

	it('counts none in an empty database', async () => {
		expect(await countPendingInvitations(database.db, now)).toBe(0);
	});

	it('counts the pending ones, and not the accepted, revoked or expired', async () => {
		await invite('pending@example.org');
		await invite('another@example.org');
		const accepted = await invite('accepted@example.org');
		await acceptInvitation(database.db, accepted.token, now, person);
		const revoked = await invite('revoked@example.org');
		await revokeInvitation(database.db, revoked.invitation.id, { id: null }, now);
		await invite('expired@example.org', daysAgo(8));

		expect(await countPendingInvitations(database.db, now)).toBe(2);
		// A week and a day later, the two that were pending have run out as well.
		expect(await countPendingInvitations(database.db, new Date(now.getTime() + 8 * DAY))).toBe(0);
	});
});
