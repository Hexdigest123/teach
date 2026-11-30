import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { queryAuditTable, recordAudit } from './queries/audit';
import { createInvitation, queryInvitationTable, revokeInvitation } from './queries/invitation';
import { placePage } from './queries/table';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-03-01T12:00:00Z');

describe('placePage', () => {
	it('keeps the page between the first and the last, and the size between 1 and 200', () => {
		expect(placePage({ page: 9, pageSize: 10 }, 25)).toEqual({ page: 3, pageSize: 10, offset: 20 });
		expect(placePage({ page: 0 }, 25)).toEqual({ page: 1, pageSize: 25, offset: 0 });
		expect(placePage({ page: 2, pageSize: 5000 }, 1000)).toEqual({
			page: 2,
			pageSize: 200,
			offset: 200
		});
		expect(placePage({ page: Number.NaN, pageSize: -3 }, 0)).toEqual({
			page: 1,
			pageSize: 25,
			offset: 0
		});
	});
});

describe('the tables of the admin: order, search, filter and page in the database', () => {
	let database: TestDatabase;
	let ada: typeof schema.user.$inferSelect;
	let ben: typeof schema.user.$inferSelect;

	beforeAll(async () => {
		database = await createTestDatabase();
		const rows = await database.db
			.insert(schema.user)
			.values([
				{ name: 'Ada Admin', email: 'ada@example.org', emailVerified: true, role: 'admin' },
				{ name: '', email: 'ben.member@example.org', emailVerified: true }
			])
			.returning();
		[ada, ben] = rows as [typeof ada, typeof ben];
	});
	afterAll(() => database.drop());

	describe('the audit log', () => {
		beforeAll(async () => {
			const write = (actorId: string | null, action: string, entityId: string) =>
				recordAudit(database.db, { actorId, action, entityType: 'thing', entityId });
			await write(ada.id, 'zz.alpha', 'a-1');
			await write(ben.id, 'zz.beta', 'b-2');
			await write(null, 'zz.alpha', 'c-3');
			await write(ada.id, 'zz.gamma', 'd-4');
			await write(ben.id, 'zz.beta', 'e-5');
		});

		const ids = (page: { items: { entityId: string | null }[] }) =>
			page.items.map((item) => item.entityId);

		it('runs newest first by default and counts every match', async () => {
			const page = await queryAuditTable(database.db);
			expect(page.total).toBeGreaterThanOrEqual(5);
			expect(ids(await queryAuditTable(database.db, { search: 'zz.', pageSize: 10 }))).toEqual([
				'e-5',
				'd-4',
				'c-3',
				'b-2',
				'a-1'
			]);
		});

		it('orders by a column in either direction, and breaks ties by time', async () => {
			const byAction = await queryAuditTable(database.db, {
				search: 'zz.',
				sort: 'action',
				direction: 'asc'
			});
			expect(byAction.items.map((item) => item.action)).toEqual([
				'zz.alpha',
				'zz.alpha',
				'zz.beta',
				'zz.beta',
				'zz.gamma'
			]);
			expect(ids(byAction)).toEqual(['c-3', 'a-1', 'e-5', 'b-2', 'd-4']);

			const oldest = await queryAuditTable(database.db, {
				search: 'zz.',
				sort: 'time',
				direction: 'asc'
			});
			expect(ids(oldest)).toEqual(['a-1', 'b-2', 'c-3', 'd-4', 'e-5']);
		});

		it('orders by person, with the system, who has none, first', async () => {
			const page = await queryAuditTable(database.db, {
				search: 'zz.',
				sort: 'actor',
				direction: 'asc'
			});
			expect(page.items.map((item) => item.actor?.email ?? null)).toEqual([
				null,
				'ada@example.org',
				'ada@example.org',
				'ben.member@example.org',
				'ben.member@example.org'
			]);
		});

		it('searches the action, the entity and the person, and nothing else', async () => {
			expect((await queryAuditTable(database.db, { search: 'zz.gamma' })).total).toBe(1);
			expect(ids(await queryAuditTable(database.db, { search: 'c-3' }))).toEqual(['c-3']);
			expect(
				(await queryAuditTable(database.db, { search: 'ben.member', pageSize: 1 })).total
			).toBeGreaterThanOrEqual(2);
			// The wildcard of LIKE means nothing here.
			expect((await queryAuditTable(database.db, { search: 'zz_' })).total).toBe(0);
		});

		it('filters by action and person together with the search', async () => {
			const page = await queryAuditTable(database.db, {
				action: 'zz.beta',
				actor: 'ben',
				search: 'e-5'
			});
			expect(ids(page)).toEqual(['e-5']);
			expect(page.total).toBe(1);
		});

		it('cuts pages, counts all rows and moves a page that is too far to the last', async () => {
			const first = await queryAuditTable(database.db, { search: 'zz.', pageSize: 2, page: 1 });
			const second = await queryAuditTable(database.db, { search: 'zz.', pageSize: 2, page: 2 });
			const far = await queryAuditTable(database.db, { search: 'zz.', pageSize: 2, page: 99 });
			expect(first.total).toBe(5);
			expect(ids(first)).toEqual(['e-5', 'd-4']);
			expect(ids(second)).toEqual(['c-3', 'b-2']);
			expect(far.page).toBe(3);
			expect(ids(far)).toEqual(['a-1']);
		});

		it('ignores a column it does not know', async () => {
			const page = await queryAuditTable(database.db, {
				search: 'zz.',
				sort: 'detail; drop table audit_log' as never
			});
			expect(page.total).toBe(5);
		});
	});

	describe('the invitations', () => {
		const actor = () => ({ id: ada.id });
		beforeAll(async () => {
			const invite = (email: string, role: 'member' | 'admin', at: Date, by = actor()) =>
				createInvitation(database.db, { email, role }, by, at);
			await invite('carol.t@example.org', 'member', new Date(now.getTime() - 3 * DAY));
			const revoked = await invite(
				'dave.t@example.org',
				'member',
				new Date(now.getTime() - 2 * DAY)
			);
			await revokeInvitation(database.db, revoked.invitation.id, actor(), now);
			await invite('erin.t@example.org', 'admin', new Date(now.getTime() - 1 * DAY));
			// Created a month before: expired at `now`.
			await invite('frank.t@example.org', 'member', new Date(now.getTime() - 30 * DAY));
			await invite('grace.t@example.org', 'member', now, { id: ben.id });
		});

		const emails = (page: { items: { email: string }[] }) => page.items.map((item) => item.email);
		const only = { search: '.t@example.org' };

		it('orders by every column, newest first by default', async () => {
			// Newest first is the order the invitations were made in, not the day they say they began.
			expect(emails(await queryInvitationTable(database.db, only, now))).toEqual([
				'grace.t@example.org',
				'frank.t@example.org',
				'erin.t@example.org',
				'dave.t@example.org',
				'carol.t@example.org'
			]);
			expect(
				emails(
					await queryInvitationTable(
						database.db,
						{ ...only, sort: 'email', direction: 'desc' },
						now
					)
				)
			).toEqual([
				'grace.t@example.org',
				'frank.t@example.org',
				'erin.t@example.org',
				'dave.t@example.org',
				'carol.t@example.org'
			]);
			const byState = await queryInvitationTable(database.db, { ...only, sort: 'status' }, now);
			expect(byState.items.map((item) => item.status)).toEqual([
				'pending',
				'pending',
				'pending',
				'expired',
				'revoked'
			]);
			const byInviter = await queryInvitationTable(
				database.db,
				{ ...only, sort: 'invitedBy' },
				now
			);
			expect(byInviter.items.at(-1)?.email).toBe('grace.t@example.org');
			const byRole = await queryInvitationTable(database.db, { ...only, sort: 'role' }, now);
			expect(byRole.items[0]?.role).toBe('admin');
		});

		it('filters by state and role', async () => {
			expect(
				emails(await queryInvitationTable(database.db, { ...only, status: 'expired' }, now))
			).toEqual(['frank.t@example.org']);
			expect(
				emails(await queryInvitationTable(database.db, { ...only, role: 'admin' }, now))
			).toEqual(['erin.t@example.org']);
			expect(
				(await queryInvitationTable(database.db, { ...only, status: 'accepted' }, now)).total
			).toBe(0);
		});

		it('searches the address and the person who invited, in any case', async () => {
			expect(emails(await queryInvitationTable(database.db, { search: 'GRACE.T' }, now))).toEqual([
				'grace.t@example.org'
			]);
			// Ben has no name: his address is what the table shows for him.
			expect(
				emails(await queryInvitationTable(database.db, { search: 'ben.member' }, now))
			).toEqual(['grace.t@example.org']);
			expect((await queryInvitationTable(database.db, { search: '%' }, now)).total).toBe(0);
		});

		it('cuts pages and counts all rows', async () => {
			const second = await queryInvitationTable(
				database.db,
				{ ...only, pageSize: 2, page: 2 },
				now
			);
			expect(second.total).toBe(5);
			expect(emails(second)).toEqual(['erin.t@example.org', 'dave.t@example.org']);
			const last = await queryInvitationTable(database.db, { ...only, pageSize: 2, page: 7 }, now);
			expect(last.page).toBe(3);
			expect(emails(last)).toEqual(['carol.t@example.org']);
		});
	});
});
