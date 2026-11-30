import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { countUsers, findUserByEmail, findUserById, hasAdmin, listUsers } from './queries/user';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

describe('user queries', () => {
	let database: TestDatabase;

	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	it('finds nobody in an empty database, and reports no admin', async () => {
		expect(await findUserByEmail(database.db, 'nobody@example.org')).toBeUndefined();
		expect(await hasAdmin(database.db)).toBe(false);
	});

	it('does not count a member as an admin', async () => {
		await database.db
			.insert(schema.user)
			.values({ name: 'Member', email: 'member@example.org', emailVerified: true });
		expect(await hasAdmin(database.db)).toBe(false);
	});

	it('finds a user by address or id, with the fields sign-in needs and nothing more', async () => {
		const [row] = await database.db
			.insert(schema.user)
			.values({
				name: 'Ada',
				email: 'ada@example.org',
				emailVerified: true,
				role: 'admin',
				locale: 'en',
				timeZone: 'Europe/Berlin'
			})
			.returning();
		const expected = {
			id: row?.id,
			email: 'ada@example.org',
			name: 'Ada',
			role: 'admin',
			locale: 'en',
			timeZone: 'Europe/Berlin'
		};
		expect(await findUserByEmail(database.db, 'ada@example.org')).toEqual(expected);
		expect(await findUserById(database.db, row?.id ?? '')).toEqual(expected);
		expect(await hasAdmin(database.db)).toBe(true);
	});
});

describe('counting and listing users', () => {
	let database: TestDatabase;

	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	const insert = async (
		name: string,
		email: string,
		role: 'admin' | 'member',
		createdAt: string
	): Promise<string> => {
		const [row] = await database.db
			.insert(schema.user)
			.values({ name, email, role, locale: 'en', createdAt: new Date(createdAt) })
			.returning();
		if (!row) throw new Error('the user was not stored');
		return row.id;
	};

	it('counts nobody in an empty database', async () => {
		expect(await countUsers(database.db)).toEqual({ total: 0, admins: 0 });
		expect(await listUsers(database.db)).toEqual({ items: [], total: 0 });
	});

	it('counts the accounts and the admins among them', async () => {
		await insert('Ada Admin', 'ada@example.org', 'admin', '2026-01-01T10:00:00Z');
		await insert('Ben Member', 'ben@example.org', 'member', '2026-01-02T10:00:00Z');
		await insert('Cy Member', 'cy@example.org', 'member', '2026-01-03T10:00:00Z');
		expect(await countUsers(database.db)).toEqual({ total: 3, admins: 1 });
	});

	it('lists the newest first, with the number of passkeys of each', async () => {
		const ben = await findUserByEmail(database.db, 'ben@example.org');
		await database.db.insert(schema.passkey).values(
			['one', 'two'].map((name) => ({
				userId: ben?.id ?? '',
				credentialID: `credential-${name}`,
				publicKey: 'public-key',
				counter: 0,
				deviceType: 'singleDevice',
				backedUp: false
			}))
		);

		const { items, total } = await listUsers(database.db);

		expect(total).toBe(3);
		expect(items.map((item) => [item.email, item.passkeys])).toEqual([
			['cy@example.org', 0],
			['ben@example.org', 2],
			['ada@example.org', 0]
		]);
		expect(items[2]).toMatchObject({ name: 'Ada Admin', role: 'admin', locale: 'en' });
		expect(items[2]?.createdAt).toEqual(new Date('2026-01-01T10:00:00Z'));
	});

	it('filters by role and by a text in the name or the address, in any case', async () => {
		const admins = await listUsers(database.db, { role: 'admin' });
		expect(admins.items.map((item) => item.email)).toEqual(['ada@example.org']);
		expect(admins.total).toBe(1);

		const byName = await listUsers(database.db, { search: 'BEN m' });
		expect(byName.items.map((item) => item.email)).toEqual(['ben@example.org']);
		const byAddress = await listUsers(database.db, { search: 'cy@EXAMPLE' });
		expect(byAddress.items.map((item) => item.email)).toEqual(['cy@example.org']);

		const both = await listUsers(database.db, { role: 'member', search: 'ada' });
		expect(both).toEqual({ items: [], total: 0 });
	});

	it('takes the characters of a pattern literally', async () => {
		expect((await listUsers(database.db, { search: '%' })).total).toBe(0);
		expect((await listUsers(database.db, { search: '_' })).total).toBe(0);
	});

	it('cuts the list at the limit and still says how many match', async () => {
		const page = await listUsers(database.db, { limit: 2 });
		expect(page.items.map((item) => item.email)).toEqual(['cy@example.org', 'ben@example.org']);
		expect(page.total).toBe(3);
	});
});
