import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	call,
	callHandler,
	cookieOf,
	createPerson,
	createTestAuth,
	jsonOf,
	type TestAuth,
	type TestPerson
} from './testing.ts';
import { createVirtualAuthenticator, type VirtualAuthenticator } from './virtual-authenticator.ts';

describe('passkeys', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	/** Registers the authenticator for the person, the way the settings page will. */
	async function register(
		person: TestPerson,
		authenticator: VirtualAuthenticator,
		name?: string
	): Promise<Response> {
		const options = await call(t, '/passkey/generate-register-options', { cookie: person.cookie });
		expect(options.status).toBe(200);
		const cookie = `${person.cookie}; ${cookieOf(options)}`;
		return call(t, '/passkey/verify-registration', {
			cookie,
			body: { response: authenticator.register((await jsonOf(options)) as never), name }
		});
	}

	/** Signs in with the authenticator, as the sign-in page will. */
	async function signIn(authenticator: VirtualAuthenticator): Promise<Response> {
		const options = await call(t, '/passkey/generate-authenticate-options');
		expect(options.status).toBe(200);
		return call(t, '/passkey/verify-authentication', {
			cookie: cookieOf(options),
			body: { response: authenticator.authenticate((await jsonOf(options)) as never) }
		});
	}

	it('asks for a discoverable credential and for the person to be verified, on the domain of the site', async () => {
		const person = await createPerson(t);
		const response = await call(t, '/passkey/generate-register-options', { cookie: person.cookie });
		const options = (await jsonOf(response)) as {
			rp: { id: string; name: string };
			authenticatorSelection: { residentKey: string; userVerification: string };
			user: { name: string };
		};
		expect(options.rp).toMatchObject({ id: 'localhost', name: 'teach' });
		expect(options.authenticatorSelection).toMatchObject({
			residentKey: 'required',
			userVerification: 'required'
		});
		expect(options.user.name).toBe(person.email);
	});

	it('takes the domain from the origin of the site', async () => {
		const other = await createTestAuth({ origin: 'https://teach.example.org' });
		try {
			const person = await createPerson(other);
			const response = await call(other, '/passkey/generate-register-options', {
				cookie: person.cookie
			});
			expect(((await jsonOf(response)) as { rp: { id: string } }).rp.id).toBe('teach.example.org');
		} finally {
			await other.cleanup();
		}
	});

	it('registers a passkey for a signed-in person, announces it by mail and lists it', async () => {
		const person = await createPerson(t);
		const authenticator = createVirtualAuthenticator(t.origin);
		const before = t.mailer.sent.length;

		const response = await register(person, authenticator, 'Work laptop');
		expect(response.status).toBe(200);

		const { rows } = await t.database.pool.query<{
			user_id: string;
			name: string;
			counter: number;
		}>('select user_id, name, counter from passkey where credential_id = $1', [
			authenticator.credentialId
		]);
		expect(rows).toEqual([{ user_id: person.id, name: 'Work laptop', counter: 0 }]);

		const [message] = (await t.mailer.waitFor(before + 1)).slice(before);
		expect(message).toMatchObject({
			kind: 'new-passkey',
			to: person.email,
			locale: 'de',
			data: { deviceName: 'Work laptop', settingsLink: `${t.origin}/settings` }
		});

		const listed = (await (
			await callHandler(t, '/passkey/list-user-passkeys', { cookie: person.cookie })
		).json()) as { name: string }[];
		expect(listed.map((passkey) => passkey.name)).toEqual(['Work laptop']);
	});

	it('signs the person in with the passkey and starts a session', async () => {
		const person = await createPerson(t);
		const authenticator = createVirtualAuthenticator(t.origin);
		await register(person, authenticator);

		const response = await signIn(authenticator);
		expect(response.status).toBe(200);
		const session = await jsonOf(
			await callHandler(t, '/get-session', { cookie: cookieOf(response) })
		);
		expect(session).toMatchObject({ user: { id: person.id, email: person.email } });

		// The counter of the credential moved on.
		const { rows } = await t.database.pool.query<{ counter: number }>(
			'select counter from passkey where credential_id = $1',
			[authenticator.credentialId]
		);
		expect(rows[0]?.counter).toBe(1);
	});

	it('refuses a challenge that is used twice', async () => {
		const person = await createPerson(t);
		const authenticator = createVirtualAuthenticator(t.origin);
		await register(person, authenticator);

		const options = await call(t, '/passkey/generate-authenticate-options');
		const cookie = cookieOf(options);
		const answer = authenticator.authenticate((await jsonOf(options)) as never);
		const first = await call(t, '/passkey/verify-authentication', {
			cookie,
			body: { response: answer }
		});
		const replay = await call(t, '/passkey/verify-authentication', {
			cookie,
			body: { response: answer }
		});
		expect(first.status).toBe(200);
		expect(replay.ok).toBe(false);
	});

	it('refuses a passkey that was made for another site', async () => {
		const person = await createPerson(t);
		const phishing = createVirtualAuthenticator('https://teach.evil.example');
		const response = await register(person, phishing);
		expect(response.ok).toBe(false);
		const { rows } = await t.database.pool.query('select 1 from passkey where user_id = $1', [
			person.id
		]);
		expect(rows).toEqual([]);
	});

	it('refuses an authenticator that did not verify the person', async () => {
		const person = await createPerson(t);
		const careless = createVirtualAuthenticator(t.origin, { verifiesUser: false });
		const response = await register(person, careless);
		expect(response.ok).toBe(false);
	});

	it('does not sign in with a passkey that was never registered', async () => {
		const stranger = createVirtualAuthenticator(t.origin);
		const response = await signIn(stranger);
		expect(response.ok).toBe(false);
		expect(response.headers.getSetCookie()).toEqual([]);
	});

	it('refuses a credential id that is held already with one calm answer, whoever holds it', async () => {
		const first = await createPerson(t);
		const second = await createPerson(t);
		const original = createVirtualAuthenticator(t.origin);
		const before = t.mailer.sent.length;
		expect((await register(first, original, 'Original')).status).toBe(200);
		// The mail about the passkey is sent in the background.
		await t.mailer.waitFor(before + 1);
		const mailed = t.mailer.sent.length;
		const audited = async () =>
			(await t.database.pool.query("select 1 from audit_log where action = 'auth.passkey.add'"))
				.rowCount;
		const audits = await audited();

		const attempt = async (person: TestPerson, authenticator: VirtualAuthenticator) => {
			const options = await call(t, '/passkey/generate-register-options', {
				cookie: person.cookie
			});
			const answer = authenticator.register((await jsonOf(options)) as never) as {
				id: string;
				rawId: string;
			};
			return { options, answer };
		};
		const send = async (
			person: TestPerson,
			options: Response,
			answer: unknown
		): Promise<{ status: number; body: string }> => {
			const response = await call(t, '/passkey/verify-registration', {
				cookie: `${person.cookie}; ${cookieOf(options)}`,
				body: { response: answer, name: 'Again' }
			});
			return { status: response.status, body: await response.text() };
		};

		const clash = createVirtualAuthenticator(t.origin, { credentialId: original.credentialId });
		// Held by another person.
		const byOther = await attempt(second, clash);
		const ofOther = await send(second, byOther.options, byOther.answer);
		// Held by the same person, as a second registration of the passkey they have.
		const bySelf = await attempt(first, clash);
		const ofSelf = await send(first, bySelf.options, bySelf.answer);
		// The request names another id than the attestation holds: the attestation counts.
		const lying = await attempt(second, clash);
		const fresh = createVirtualAuthenticator(t.origin).credentialId;
		const ofLiar = await send(second, lying.options, {
			...(lying.answer as object),
			id: fresh,
			rawId: fresh
		});

		expect(ofOther.status).toBe(400);
		expect(JSON.parse(ofOther.body)).toEqual({
			message: 'This passkey could not be added',
			code: 'PASSKEY_NOT_ADDED'
		});
		expect(ofSelf).toEqual(ofOther);
		expect(ofLiar).toEqual(ofOther);
		for (const secret of [first.id, first.email, second.id, original.credentialId]) {
			expect(ofOther.body).not.toContain(secret);
		}

		// Nothing was added, changed, mailed or written down.
		const { rows } = await t.database.pool.query<{ user_id: string; name: string }>(
			'select user_id, name from passkey where credential_id = $1',
			[original.credentialId]
		);
		expect(rows).toEqual([{ user_id: first.id, name: 'Original' }]);
		const none = await t.database.pool.query('select 1 from passkey where credential_id = $1', [
			fresh
		]);
		expect(none.rowCount).toBe(0);
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(t.mailer.sent).toHaveLength(mailed);
		expect(await audited()).toBe(audits);
	});

	it('does not let a person register a passkey for someone else', async () => {
		const alice = await createPerson(t);
		const mallory = await createPerson(t);
		const authenticator = createVirtualAuthenticator(t.origin);

		const options = await call(t, '/passkey/generate-register-options', { cookie: alice.cookie });
		const challenge = cookieOf(options);
		// Alice's challenge, answered with Mallory's session.
		const response = await call(t, '/passkey/verify-registration', {
			cookie: `${mallory.cookie}; ${challenge}`,
			body: { response: authenticator.register((await jsonOf(options)) as never) }
		});
		expect(response.ok).toBe(false);
		const forAlice = await t.database.pool.query('select 1 from passkey where user_id = $1', [
			alice.id
		]);
		expect(forAlice.rows).toEqual([]);
	});

	it('does not let a passkey be deleted before the step-up check exists', async () => {
		const person = await createPerson(t);
		const authenticator = createVirtualAuthenticator(t.origin);
		await register(person, authenticator);
		const [{ id }] = (await (
			await callHandler(t, '/passkey/list-user-passkeys', { cookie: person.cookie })
		).json()) as { id: string }[];
		const response = await call(t, '/passkey/delete-passkey', {
			cookie: person.cookie,
			body: { id }
		});
		expect(response.status).toBe(404);
	});
});
