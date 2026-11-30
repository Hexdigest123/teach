import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findUserByEmail, findUserById, hasAdmin } from './queries/user';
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
