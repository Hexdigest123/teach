import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	findPasskeyCredential,
	listPasskeyCredentials,
	listPasskeys,
	PasskeyError,
	removePasskey,
	renamePasskey,
	setPasskeyCounter
} from './queries/passkey';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

describe('passkey queries', () => {
	let database: TestDatabase;
	let ada: string;
	let eve: string;
	let people = 0;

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

	/** A person of their own, so that a test can change passkeys without touching the others. */
	const newPerson = async () => {
		people += 1;
		const [row] = await database.db
			.insert(schema.user)
			.values({
				name: `Person ${people}`,
				email: `person${people}@example.org`,
				emailVerified: true
			})
			.returning();
		return row?.id ?? '';
	};

	const auditOf = async (action: string, entityId: string) =>
		(
			await database.pool.query<{
				actor_id: string | null;
				ip_hash: string | null;
				entity_type: string;
				detail: Record<string, unknown>;
			}>(
				'select actor_id, ip_hash, entity_type, detail from audit_log where action = $1 and entity_id = $2 order by id',
				[action, entityId]
			)
		).rows;

	const namesOf = async (userId: string) =>
		(await listPasskeys(database.db, userId)).map((row) => row.name);

	beforeAll(async () => {
		database = await createTestDatabase();
		const rows = await database.db
			.insert(schema.user)
			.values([
				{ name: 'Ada', email: 'ada@example.org', emailVerified: true },
				{ name: 'Eve', email: 'eve@example.org', emailVerified: true }
			])
			.returning();
		ada = rows[0]?.id ?? '';
		eve = rows[1]?.id ?? '';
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

	describe('renaming', () => {
		it('renames a passkey of the person and writes it down', async () => {
			const person = await newPerson();
			const row = await passkeyOf(person, 'rename-1', 'Old', '2026-01-01T00:00:00Z');
			await renamePasskey(database.db, person, row.id, 'Work laptop', {
				id: person,
				ipHash: 'abc'
			});
			expect(await namesOf(person)).toEqual(['Work laptop']);
			expect(await auditOf('passkey.rename', row.id)).toEqual([
				{
					actor_id: person,
					ip_hash: 'abc',
					entity_type: 'passkey',
					detail: { schema_version: 1 }
				}
			]);
		});

		it('refuses the passkey of another person and an id that nobody has, in the same way', async () => {
			const person = await newPerson();
			const other = await newPerson();
			const theirs = await passkeyOf(other, 'rename-2', 'Theirs', '2026-01-01T00:00:00Z');
			const refusals: unknown[] = [];
			for (const id of [theirs.id, '019a0000-0000-7000-8000-000000000000', 'not-an-id', '']) {
				try {
					await renamePasskey(database.db, person, id, 'Mine now', { id: person });
				} catch (error) {
					refusals.push(error);
				}
			}
			expect(refusals).toHaveLength(4);
			for (const error of refusals) {
				expect(error).toBeInstanceOf(PasskeyError);
				expect((error as PasskeyError).code).toBe('not_found');
				expect((error as PasskeyError).message).toBe((refusals[0] as PasskeyError).message);
			}
			expect(await namesOf(other)).toEqual(['Theirs']);
			expect(await auditOf('passkey.rename', theirs.id)).toEqual([]);
		});
	});

	describe('removing', () => {
		it('removes one of several without a step-up, and writes it down', async () => {
			const person = await newPerson();
			const first = await passkeyOf(person, 'remove-1a', 'Laptop', '2026-01-01T00:00:00Z');
			await passkeyOf(person, 'remove-1b', 'Phone', '2026-01-02T00:00:00Z');
			const result = await removePasskey(
				database.db,
				person,
				first.id,
				{ stepUp: false },
				{ id: person, ipHash: 'abc' }
			);
			expect(result).toEqual({ name: 'Laptop', remaining: 1 });
			expect(await namesOf(person)).toEqual(['Phone']);
			expect(await auditOf('passkey.remove', first.id)).toEqual([
				{
					actor_id: person,
					ip_hash: 'abc',
					entity_type: 'passkey',
					detail: { remaining: 1, last: false, step_up: false, schema_version: 1 }
				}
			]);
		});

		it('refuses the last one without a step-up, and removes it with one', async () => {
			const person = await newPerson();
			const only = await passkeyOf(person, 'remove-2', 'Only', '2026-01-01T00:00:00Z');
			await expect(
				removePasskey(database.db, person, only.id, { stepUp: false }, { id: person })
			).rejects.toMatchObject({ code: 'step_up_required' });
			expect(await namesOf(person)).toEqual(['Only']);
			expect(await auditOf('passkey.remove', only.id)).toEqual([]);

			const result = await removePasskey(
				database.db,
				person,
				only.id,
				{ stepUp: true },
				{ id: person }
			);
			expect(result).toEqual({ name: 'Only', remaining: 0 });
			expect(await namesOf(person)).toEqual([]);
			expect((await auditOf('passkey.remove', only.id))[0]?.detail).toEqual({
				remaining: 0,
				last: true,
				step_up: true,
				schema_version: 1
			});
		});

		it('cannot take the last two at once without the step-up', async () => {
			const person = await newPerson();
			const first = await passkeyOf(person, 'remove-3a', 'A', '2026-01-01T00:00:00Z');
			const second = await passkeyOf(person, 'remove-3b', 'B', '2026-01-02T00:00:00Z');
			const settled = await Promise.allSettled([
				removePasskey(database.db, person, first.id, { stepUp: false }, { id: person }),
				removePasskey(database.db, person, second.id, { stepUp: false }, { id: person })
			]);
			expect(settled.map((outcome) => outcome.status).sort()).toEqual(['fulfilled', 'rejected']);
			const refused = settled.find((outcome) => outcome.status === 'rejected');
			expect((refused as PromiseRejectedResult).reason).toMatchObject({
				code: 'step_up_required'
			});
			expect(await listPasskeys(database.db, person)).toHaveLength(1);
		});

		it('refuses the passkey of another person without telling it from one that nobody has', async () => {
			const person = await newPerson();
			const other = await newPerson();
			await passkeyOf(person, 'remove-4a', 'Mine', '2026-01-01T00:00:00Z');
			const theirs = await passkeyOf(other, 'remove-4b', 'Theirs', '2026-01-01T00:00:00Z');
			const refusals: PasskeyError[] = [];
			for (const id of [theirs.id, '019a0000-0000-7000-8000-000000000000', 'not-an-id']) {
				// With a step-up as well, so that nothing but the owner stands in the way.
				await removePasskey(database.db, person, id, { stepUp: true }, { id: person }).catch(
					(error: PasskeyError) => refusals.push(error)
				);
			}
			expect(refusals.map((error) => error.code)).toEqual(['not_found', 'not_found', 'not_found']);
			expect(new Set(refusals.map((error) => error.message)).size).toBe(1);
			expect(await namesOf(other)).toEqual(['Theirs']);
			expect(await namesOf(person)).toEqual(['Mine']);
			expect(await auditOf('passkey.remove', theirs.id)).toEqual([]);
		});

		it('does not count the passkeys of another person when it decides what is last', async () => {
			const person = await newPerson();
			const other = await newPerson();
			const mine = await passkeyOf(person, 'remove-5a', 'Mine', '2026-01-01T00:00:00Z');
			await passkeyOf(other, 'remove-5b', 'Theirs 1', '2026-01-01T00:00:00Z');
			await passkeyOf(other, 'remove-5c', 'Theirs 2', '2026-01-02T00:00:00Z');
			await expect(
				removePasskey(database.db, person, mine.id, { stepUp: false }, { id: person })
			).rejects.toMatchObject({ code: 'step_up_required' });
		});
	});
});
