import { isHttpError, isRedirect } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STEP_UP_REQUIRED } from '#lib/step-up.ts';
import {
	call,
	createPerson,
	createTestAuth,
	jsonOf,
	requestCode,
	type TestAuth,
	type TestPerson
} from '../auth/testing.ts';
import {
	createVirtualAuthenticator,
	type VirtualAuthenticator
} from '../auth/virtual-authenticator.ts';
import {
	loadPasskeys,
	removePasskeyAction,
	renamePasskeyAction,
	type PasskeyDeps
} from './passkeys.ts';
import { eventFor, registerPasskeyFor, thrownBy } from './testing.ts';

describe('the passkey settings', () => {
	let t: TestAuth;
	let deps: PasskeyDeps;

	beforeAll(async () => {
		t = await createTestAuth();
		deps = {
			db: t.database.db,
			stepUp: t.stepUp,
			actorOf: (event) => t.auditor.actorOf(event)
		};
	});
	afterAll(() => t.cleanup());

	interface Owner {
		person: TestPerson;
		authenticator: VirtualAuthenticator;
		/** The id of the passkey in the table. */
		id: string;
	}

	const idOf = async (authenticator: VirtualAuthenticator) =>
		(
			await t.database.pool.query<{ id: string }>(
				'select id from passkey where credential_id = $1',
				[authenticator.credentialId]
			)
		).rows[0]?.id ?? '';

	/** A person who has the passkeys that are asked for, each named after its number. */
	async function personWith(count: number): Promise<{ person: TestPerson; owned: Owner[] }> {
		const person = await createPerson(t);
		const owned: Owner[] = [];
		for (let number = 1; number <= count; number++) {
			const authenticator = createVirtualAuthenticator(t.origin);
			const response = await registerPasskeyFor(t, person, authenticator, `Passkey ${number}`);
			expect(response.status).toBe(200);
			owned.push({ person, authenticator, id: await idOf(authenticator) });
		}
		return { person, owned };
	}

	const namesOf = async (person: TestPerson) =>
		(
			await t.database.pool.query<{ name: string | null }>(
				'select name from passkey where user_id = $1 order by created_at, id',
				[person.id]
			)
		).rows.map((row) => row.name);

	const auditOf = async (actorId: string, action: string) =>
		(
			await t.database.pool.query<{ entity_id: string; detail: Record<string, unknown> }>(
				'select entity_id, detail from audit_log where actor_id = $1 and action = $2 order by id',
				[actorId, action]
			)
		).rows;

	/** Confirms the session of the person with a code from the mail, as the dialog does. */
	async function confirm(person: TestPerson) {
		const event = await eventFor(t, { person });
		const code = await requestCode(t, person.email);
		expect(await t.stepUp.confirmWithCode(event, code)).toEqual({ ok: true });
	}

	const form = (id: string, name?: string): Record<string, string> =>
		name === undefined ? { id } : { id, name };
	const failure = (result: unknown) => result as { status: number; data: Record<string, unknown> };
	const unknownId = '019a0000-0000-7000-8000-000000000000';

	describe('showing', () => {
		it('lists the passkeys of the signed-in person, and never those of another or key material', async () => {
			const { person, owned } = await personWith(2);
			const other = await personWith(1);
			const loaded = await loadPasskeys(deps, await eventFor(t, { person }));
			expect(loaded.passkeys.map((passkey) => passkey.name)).toEqual(['Passkey 1', 'Passkey 2']);
			expect(loaded.passkeys.map((passkey) => passkey.id)).toEqual(owned.map((own) => own.id));
			expect(loaded.email).toBe(person.email);
			expect(Object.keys(loaded.passkeys[0] ?? {}).sort()).toEqual([
				'backedUp',
				'createdAt',
				'deviceType',
				'id',
				'name'
			]);
			const text = JSON.stringify(loaded);
			expect(text).not.toContain(other.owned[0]?.id ?? 'x');
			expect(text).not.toContain(owned[0]?.authenticator.credentialId ?? 'x');
			expect(text).not.toContain(other.person.email);
		});

		it('gives an empty list to a person who has none', async () => {
			const person = await createPerson(t);
			expect((await loadPasskeys(deps, await eventFor(t, { person }))).passkeys).toEqual([]);
		});

		it('sends someone who is not signed in to the sign-in page', async () => {
			const thrown = await thrownBy(async () =>
				loadPasskeys(deps, await eventFor(t, { person: null }))
			);
			expect(isRedirect(thrown)).toBe(true);
		});
	});

	describe('renaming', () => {
		it('renames a passkey of the person, trimmed, and writes it down', async () => {
			const { person, owned } = await personWith(2);
			const result = await renamePasskeyAction(
				deps,
				await eventFor(t, { person, form: form(owned[1]?.id ?? '', '  Work laptop ') })
			);
			expect(result).toEqual({ form: 'rename', done: true, name: 'Work laptop' });
			expect(await namesOf(person)).toEqual(['Passkey 1', 'Work laptop']);
			const [entry, ...more] = await auditOf(person.id, 'passkey.rename');
			expect(more).toEqual([]);
			expect(entry?.entity_id).toBe(owned[1]?.id);
		});

		it.each([
			['an empty name', ' '],
			['a name of 61 characters', 'a'.repeat(61)],
			['a name with a line break', 'Work\nlaptop'],
			['a name with a control character', 'Work\u0007laptop']
		])('refuses %s and changes nothing', async (_, name) => {
			const { person, owned } = await personWith(1);
			const result = failure(
				await renamePasskeyAction(
					deps,
					await eventFor(t, { person, form: form(owned[0]?.id ?? '', name) })
				)
			);
			expect(result.status).toBe(400);
			expect(result.data).toMatchObject({ form: 'rename', problem: 'invalid_name' });
			expect(await namesOf(person)).toEqual(['Passkey 1']);
			expect(await auditOf(person.id, 'passkey.rename')).toEqual([]);
		});

		it('refuses the passkey of another person as it refuses an id that nobody has', async () => {
			const { person } = await personWith(1);
			const stranger = await personWith(1);
			const theirs = failure(
				await renamePasskeyAction(
					deps,
					await eventFor(t, { person, form: form(stranger.owned[0]?.id ?? '', 'Mine now') })
				)
			);
			const unknown = failure(
				await renamePasskeyAction(
					deps,
					await eventFor(t, { person, form: form(unknownId, 'Mine now') })
				)
			);
			expect(theirs.status).toBe(404);
			expect(theirs.data).toMatchObject({ form: 'rename', problem: 'not_found' });
			expect({ ...theirs, data: { ...theirs.data, id: null } }).toEqual({
				...unknown,
				data: { ...unknown.data, id: null }
			});
			expect(await namesOf(stranger.person)).toEqual(['Passkey 1']);
			expect(await auditOf(person.id, 'passkey.rename')).toEqual([]);
		});

		it.each(['', 'not-an-id', '1; drop table passkey', unknownId.toUpperCase().slice(1)])(
			'refuses the id %j as a form that is not valid',
			async (id) => {
				const { person } = await personWith(1);
				const result = failure(
					await renamePasskeyAction(deps, await eventFor(t, { person, form: form(id, 'Name') }))
				);
				expect(result.status).toBe(400);
				expect(result.data).toMatchObject({ problem: 'invalid_form' });
			}
		);

		it('sends someone who is not signed in to the sign-in page', async () => {
			const { owned } = await personWith(1);
			const thrown = await thrownBy(async () =>
				renamePasskeyAction(
					deps,
					await eventFor(t, { person: null, form: form(owned[0]?.id ?? '', 'Eve') })
				)
			);
			expect(isRedirect(thrown)).toBe(true);
			expect(await namesOf(owned[0]?.person)).toEqual(['Passkey 1']);
		});
	});

	describe('removing', () => {
		it('removes one of several without a step-up, and writes it down', async () => {
			const { person, owned } = await personWith(2);
			const result = await removePasskeyAction(
				deps,
				await eventFor(t, { person, form: form(owned[0]?.id ?? '') })
			);
			expect(result).toEqual({ form: 'remove', done: true, name: 'Passkey 1' });
			expect(await namesOf(person)).toEqual(['Passkey 2']);
			const [entry] = await auditOf(person.id, 'passkey.remove');
			expect(entry).toMatchObject({
				entity_id: owned[0]?.id,
				detail: { remaining: 1, last: false, step_up: false }
			});
		});

		it('refuses the last one until the person confirmed it is them, with the answer that asks for it', async () => {
			const { person, owned } = await personWith(1);
			const thrown = await thrownBy(async () =>
				removePasskeyAction(deps, await eventFor(t, { person, form: form(owned[0]?.id ?? '') }))
			);
			expect(isHttpError(thrown)).toBe(true);
			expect(thrown).toMatchObject({ status: 403, body: { code: STEP_UP_REQUIRED } });
			expect(await namesOf(person)).toEqual(['Passkey 1']);
			expect(await auditOf(person.id, 'passkey.remove')).toEqual([]);

			await confirm(person);
			const result = await removePasskeyAction(
				deps,
				await eventFor(t, { person, form: form(owned[0]?.id ?? '') })
			);
			expect(result).toEqual({ form: 'remove', done: true, name: 'Passkey 1' });
			expect(await namesOf(person)).toEqual([]);
			const [entry] = await auditOf(person.id, 'passkey.remove');
			expect(entry?.detail).toMatchObject({ remaining: 0, last: true, step_up: true });
		});

		it('refuses the last one when the confirmation belongs to another session or person', async () => {
			const { person, owned } = await personWith(1);
			const other = await createPerson(t);
			await confirm(other);
			// Another session of the same person, signed in by code and confirmed.
			const second = await call(t, '/sign-in/email-otp', {
				body: { email: person.email, otp: await requestCode(t, person.email) }
			});
			const secondCookie = (
				second.headers.getSetCookie().map((line) => line.split(';')[0]) ?? []
			).join('; ');
			const asSecond = await eventFor(t, { person, cookie: secondCookie });
			const code = await requestCode(t, person.email);
			expect(await t.stepUp.confirmWithCode(asSecond, code)).toEqual({ ok: true });

			const thrown = await thrownBy(async () =>
				removePasskeyAction(deps, await eventFor(t, { person, form: form(owned[0]?.id ?? '') }))
			);
			expect(thrown).toMatchObject({ status: 403, body: { code: STEP_UP_REQUIRED } });
			expect(await namesOf(person)).toEqual(['Passkey 1']);
		});

		it('refuses the passkey of another person, even with a confirmation, as it refuses an id nobody has', async () => {
			const { person } = await personWith(2);
			const stranger = await personWith(1);
			await confirm(person);
			const theirs = failure(
				await removePasskeyAction(
					deps,
					await eventFor(t, { person, form: form(stranger.owned[0]?.id ?? '') })
				)
			);
			const unknown = failure(
				await removePasskeyAction(deps, await eventFor(t, { person, form: form(unknownId) }))
			);
			expect(theirs.status).toBe(404);
			expect(theirs.data).toMatchObject({ form: 'remove', problem: 'not_found' });
			expect({ ...theirs, data: { ...theirs.data, id: null } }).toEqual({
				...unknown,
				data: { ...unknown.data, id: null }
			});
			// Neither the passkey of the stranger nor the ones of the person went.
			expect(await namesOf(stranger.person)).toEqual(['Passkey 1']);
			expect(await namesOf(person)).toEqual(['Passkey 1', 'Passkey 2']);
			expect(await auditOf(person.id, 'passkey.remove')).toEqual([]);
		});

		it('does not count the passkeys of another person when it decides what the last one is', async () => {
			const { person, owned } = await personWith(1);
			await personWith(2);
			const thrown = await thrownBy(async () =>
				removePasskeyAction(deps, await eventFor(t, { person, form: form(owned[0]?.id ?? '') }))
			);
			expect(thrown).toMatchObject({ status: 403, body: { code: STEP_UP_REQUIRED } });
		});

		it.each(['', 'not-an-id'])('refuses the id %j as a form that is not valid', async (id) => {
			const { person } = await personWith(1);
			const result = failure(
				await removePasskeyAction(deps, await eventFor(t, { person, form: form(id) }))
			);
			expect(result.status).toBe(400);
			expect(result.data).toMatchObject({ problem: 'invalid_form' });
			expect(await namesOf(person)).toEqual(['Passkey 1']);
		});

		it('sends someone who is not signed in to the sign-in page and removes nothing', async () => {
			const { person, owned } = await personWith(2);
			const thrown = await thrownBy(async () =>
				removePasskeyAction(
					deps,
					await eventFor(t, { person: null, form: form(owned[0]?.id ?? '') })
				)
			);
			expect(isRedirect(thrown)).toBe(true);
			expect(await namesOf(person)).toEqual(['Passkey 1', 'Passkey 2']);
		});
	});

	describe('the paths of Better Auth', () => {
		it('answer 404 for renaming and removing, so that the settings are the one way', async () => {
			const { person, owned } = await personWith(2);
			for (const path of ['/passkey/update-passkey', '/passkey/delete-passkey']) {
				const response = await call(t, path, {
					cookie: person.cookie,
					body: { id: owned[0]?.id, name: 'Hijacked' }
				});
				expect(response.status, path).toBe(404);
			}
			expect(await namesOf(person)).toEqual(['Passkey 1', 'Passkey 2']);
		});

		it('take the name of a new passkey only as the app writes names', async () => {
			const person = await createPerson(t);
			for (const name of ['a'.repeat(61), ' padded ', 'Work\nlaptop', '', 7]) {
				const response = await registerPasskeyFor(
					t,
					person,
					createVirtualAuthenticator(t.origin),
					name as string
				);
				expect(response.status, JSON.stringify(name)).toBe(400);
				expect(await jsonOf(response)).toMatchObject({ code: 'INVALID_NAME' });
			}
			expect(await namesOf(person)).toEqual([]);

			// A passkey without a name is fine, and so is one with a good name.
			expect(
				(await registerPasskeyFor(t, person, createVirtualAuthenticator(t.origin))).status
			).toBe(200);
			expect(
				(await registerPasskeyFor(t, person, createVirtualAuthenticator(t.origin), 'Work laptop'))
					.status
			).toBe(200);
			expect(await namesOf(person)).toEqual([null, 'Work laptop']);
		});
	});
});
