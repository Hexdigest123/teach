import { createMailer } from '@teach/mail';
import {
	afterAll,
	afterEach,
	beforeAll,
	describe,
	expect,
	it,
	vi,
	type MockInstance
} from 'vitest';
import { createAuthServices } from './config.ts';
import {
	call,
	callHandler,
	cookieOf,
	createPerson,
	createTestAuth,
	jsonOf,
	requestCode,
	uniqueEmail,
	type TestAuth,
	type TestPerson
} from './testing.ts';
import { createVirtualAuthenticator } from './virtual-authenticator.ts';

interface Entry {
	actor_id: string | null;
	action: string;
	entity_id: string | null;
	detail: Record<string, unknown>;
	ip_hash: string | null;
}

/** Waits until `read` returns something, for work that the request does not wait for. */
async function eventually<T>(read: () => Promise<T | undefined>, timeoutMs = 3_000): Promise<T> {
	const deadline = Date.now() + timeoutMs;
	for (;;) {
		const found = await read();
		if (found !== undefined) return found;
		if (Date.now() > deadline) throw new Error('Nothing happened in time');
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}

describe('the mails about the security of an account', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());
	afterEach(() => vi.restoreAllMocks());

	/** A person in another language and time zone than the defaults. */
	async function createTraveller(): Promise<TestPerson> {
		const person = await createPerson(t, { email: uniqueEmail('traveller') });
		const updated = await callHandler(t, '/update-user', {
			cookie: person.cookie,
			body: { locale: 'en', timeZone: 'Europe/Berlin' }
		});
		expect(updated.status).toBe(200);
		return person;
	}

	async function addPasskey(
		person: TestPerson,
		name?: string,
		instance: TestAuth = t
	): Promise<Response> {
		const authenticator = createVirtualAuthenticator(instance.origin);
		const options = await call(instance, '/passkey/generate-register-options', {
			cookie: person.cookie
		});
		return call(instance, '/passkey/verify-registration', {
			cookie: `${person.cookie}; ${cookieOf(options)}`,
			body: { response: authenticator.register((await jsonOf(options)) as never), name }
		});
	}

	async function signInWithCode(person: TestPerson): Promise<Response> {
		const code = await requestCode(t, person.email);
		return call(t, '/sign-in/email-otp', { body: { email: person.email, otp: code } });
	}

	async function auditEntries(action: string, actorId: string): Promise<Entry[]> {
		const { rows } = await t.database.pool.query<Entry>(
			`select actor_id, action, entity_id, detail, ip_hash from audit_log
			 where action = $1 and actor_id = $2 order by id`,
			[action, actorId]
		);
		return rows;
	}

	it('announces a new passkey to the person, in their language and time zone', async () => {
		const person = await createTraveller();
		const before = t.mailer.sent.length;

		expect((await addPasskey(person, 'Work laptop')).status).toBe(200);

		const [message, ...others] = (await t.mailer.waitFor(before + 1)).slice(before);
		expect(others).toEqual([]);
		expect(message).toMatchObject({
			kind: 'new-passkey',
			to: person.email,
			locale: 'en',
			data: { deviceName: 'Work laptop', timeZone: 'Europe/Berlin' }
		});
	});

	it('announces a sign-in with a code, and only that: a passkey sign-in is not announced', async () => {
		const person = await createTraveller();
		const authenticator = createVirtualAuthenticator(t.origin);
		const options = await call(t, '/passkey/generate-register-options', { cookie: person.cookie });
		const first = t.mailer.sent.length;
		await call(t, '/passkey/verify-registration', {
			cookie: `${person.cookie}; ${cookieOf(options)}`,
			body: { response: authenticator.register((await jsonOf(options)) as never) }
		});
		// The mail about the passkey itself, which this test is not about.
		await t.mailer.waitFor(first + 1);

		const before = t.mailer.sent.length;
		const authOptions = await call(t, '/passkey/generate-authenticate-options');
		const byPasskey = await call(t, '/passkey/verify-authentication', {
			cookie: cookieOf(authOptions),
			body: { response: authenticator.authenticate((await jsonOf(authOptions)) as never) }
		});
		expect(byPasskey.status).toBe(200);
		await new Promise((resolve) => setTimeout(resolve, 150));
		expect(t.mailer.sent).toHaveLength(before);

		const byCode = await signInWithCode(person);
		expect(byCode.status).toBe(200);
		const sent = await t.mailer.waitFor(before + 2);
		expect(sent[before]?.kind).toBe('sign-in-code');
		expect(sent[before + 1]).toMatchObject({
			kind: 'code-sign-in',
			to: person.email,
			locale: 'en',
			data: { timeZone: 'Europe/Berlin', settingsLink: `${t.origin}/settings` }
		});
	});

	describe('when a message cannot be sent', () => {
		/** The lines the server logged as errors, parsed. */
		function logged(spy: MockInstance<typeof console.error>): Record<string, unknown>[] {
			return spy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
		}

		it('still registers the passkey, logs without the address, and writes an audit entry', async () => {
			const person = await createTraveller();
			const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
			// What an SMTP server says when it refuses a recipient: the address is in the text.
			t.mailer.failNext(
				Object.assign(new Error(`550 5.1.1 <${person.email}> Recipient rejected`), {
					code: 'EENVELOPE'
				})
			);

			const response = await addPasskey(person, 'Work laptop');
			expect(response.status).toBe(200);
			const stored = await t.database.pool.query('select 1 from passkey where user_id = $1', [
				person.id
			]);
			expect(stored.rows).toHaveLength(1);

			const [entry] = await eventually(async () => {
				const found = await auditEntries('auth.mail.failed', person.id);
				return found.length > 0 ? found : undefined;
			});
			expect(entry).toMatchObject({
				entity_id: person.id,
				detail: { kind: 'new-passkey', reason: 'EENVELOPE' }
			});
			expect(entry?.ip_hash).not.toBeNull();

			expect(logged(spy)).toContainEqual({
				level: 'error',
				event: 'security_mail_failed',
				kind: 'new-passkey',
				reason: 'EENVELOPE'
			});
			// Neither the log nor the audit entry knows who the message was for.
			expect(JSON.stringify(spy.mock.calls)).not.toContain(person.email);
			expect(JSON.stringify(entry)).not.toContain(person.email);
			expect(JSON.stringify(entry)).not.toContain('Work laptop');
		});

		it('still signs the person in with the code, and says why no mail followed', async () => {
			const person = await createTraveller();
			const code = await requestCode(t, person.email);
			const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
			t.mailer.failNext(new Error(`the mail server is down, to: ${person.email}`));

			const response = await call(t, '/sign-in/email-otp', {
				body: { email: person.email, otp: code }
			});
			expect(response.status).toBe(200);
			const session = await jsonOf(
				await callHandler(t, '/get-session', { cookie: cookieOf(response) })
			);
			expect(session).toMatchObject({ user: { id: person.id } });
			// The sign-in itself was recorded before the mail was tried.
			expect(await auditEntries('auth.sign_in.code', person.id)).toHaveLength(1);

			const [entry] = await eventually(async () => {
				const found = await auditEntries('auth.mail.failed', person.id);
				return found.length > 0 ? found : undefined;
			});
			expect(entry).toMatchObject({ detail: { kind: 'code-sign-in', reason: 'Error' } });
			expect(logged(spy)).toContainEqual({
				level: 'error',
				event: 'security_mail_failed',
				kind: 'code-sign-in',
				reason: 'Error'
			});
			expect(JSON.stringify(spy.mock.calls)).not.toContain(person.email);
		});

		it('does not hold the request up while the mail server is slow', async () => {
			const person = await createTraveller();
			const code = await requestCode(t, person.email);
			const send = t.mailer.send.bind(t.mailer);
			vi.spyOn(t.mailer, 'send').mockImplementation(async (message) => {
				await new Promise((resolve) => setTimeout(resolve, 1_000));
				return send(message);
			});

			const started = Date.now();
			const response = await call(t, '/sign-in/email-otp', {
				body: { email: person.email, otp: code }
			});
			expect(response.status).toBe(200);
			expect(Date.now() - started).toBeLessThan(900);
		});

		it('survives a mail server that is not there', async () => {
			// Nothing listens on port 1: a real connection failure, from the real mailer.
			const mailer = createMailer({
				host: '127.0.0.1',
				port: 1,
				secure: false,
				from: 'teach@localhost'
			});
			const broken: TestAuth = {
				...t,
				...createAuthServices({
					db: t.database.db,
					redis: t.redis,
					mailer,
					origin: t.origin,
					secret: t.secret,
					keyPrefix: t.keyPrefix
				})
			};
			const person = await createPerson(broken, { email: uniqueEmail('offline') });
			const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

			const response = await addPasskey(person, undefined, broken);
			mailer.close();
			expect(response.status).toBe(200);

			const [entry] = await eventually(async () => {
				const found = await auditEntries('auth.mail.failed', person.id);
				return found.length > 0 ? found : undefined;
			});
			// The code that the mailer gives a refused connection, and not the text of the error.
			expect(entry?.detail.reason).toMatch(/^E[A-Z]+$/);
			expect(entry?.detail.kind).toBe('new-passkey');
			expect(JSON.stringify(spy.mock.calls)).not.toContain(person.email);
		});
	});
});
