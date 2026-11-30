import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	findPasskeyCredential,
	listPasskeyCredentials,
	listPasskeys,
	setPasskeyCounter
} from './queries/passkey';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

describe('passkey queries', () => {
	let database: TestDatabase;
	let ada: string;
	let eve: string;

	const passkeyOf = async (
		userId: string,
		credentialID: string,
		name: string | null,
		at: string
	) => {
		const [row] = await database.db
			.insert(schema.passkey)
			.values({
				userId,
				credentialID,
				name,
				publicKey: `key-of-${credentialID}`,
				counter: 3,
				deviceType: 'multiDevice',
				backedUp: true,
				transports: 'internal,hybrid',
				createdAt: new Date(at)
			})
			.returning();
		if (row === undefined) throw new Error('the passkey was not stored');
		return row;
	};

	beforeAll(async () => {
		database = await createTestDatabase();
		const people = await database.db
			.insert(schema.user)
			.values([
				{ name: 'Ada', email: 'ada@example.org', emailVerified: true },
				{ name: 'Eve', email: 'eve@example.org', emailVerified: true }
			])
			.returning();
		ada = people[0]?.id ?? '';
		eve = people[1]?.id ?? '';
	});
	afterAll(() => database.drop());

	it('lists the passkeys of one person, oldest first, without the key material', async () => {
		await passkeyOf(ada, 'ada-second', 'Phone', '2026-02-01T10:00:00Z');
		await passkeyOf(ada, 'ada-first', null, '2026-01-01T10:00:00Z');
		await passkeyOf(eve, 'eve-only', 'Eve laptop', '2026-01-15T10:00:00Z');

		const listed = await listPasskeys(database.db, ada);
		expect(listed.map((row) => row.name)).toEqual([null, 'Phone']);
		expect(listed[0]).toEqual({
			id: expect.any(String) as string,
			name: null,
			deviceType: 'multiDevice',
			backedUp: true,
			createdAt: new Date('2026-01-01T10:00:00Z')
		});
		expect(JSON.stringify(listed)).not.toContain('key-of');
		expect(JSON.stringify(listed)).not.toContain('eve-only');
		expect(await listPasskeys(database.db, '00000000-0000-0000-0000-000000000000')).toEqual([]);
	});

	it('lists the credentials of one person for a challenge, and only theirs', async () => {
		const credentials = await listPasskeyCredentials(database.db, eve);
		expect(credentials.map((row) => row.credentialId)).toEqual(['eve-only']);
		expect(credentials[0]).toMatchObject({ counter: 3, transports: 'internal,hybrid' });
	});

	it('finds the passkey of a person by credential id, and not that of another, which looks like none', async () => {
		expect(await findPasskeyCredential(database.db, ada, 'ada-first')).toMatchObject({
			credentialId: 'ada-first',
			publicKey: 'key-of-ada-first',
			counter: 3
		});
		// Eve's credential, asked for as Ada, and one that does not exist at all.
		const theirs = await findPasskeyCredential(database.db, ada, 'eve-only');
		const unknown = await findPasskeyCredential(database.db, ada, 'nobody-has-this');
		expect(theirs).toBeUndefined();
		expect(unknown).toBeUndefined();
	});

	it('stores a counter for the passkey of the person only', async () => {
		const mine = await findPasskeyCredential(database.db, ada, 'ada-first');
		const theirs = await findPasskeyCredential(database.db, eve, 'eve-only');
		await setPasskeyCounter(database.db, eve, mine?.id ?? '', 99);
		expect((await findPasskeyCredential(database.db, ada, 'ada-first'))?.counter).toBe(3);
		await setPasskeyCounter(database.db, ada, mine?.id ?? '', 7);
		expect((await findPasskeyCredential(database.db, ada, 'ada-first'))?.counter).toBe(7);
		expect((await findPasskeyCredential(database.db, eve, 'eve-only'))?.counter).toBe(
			theirs?.counter
		);
	});
});
