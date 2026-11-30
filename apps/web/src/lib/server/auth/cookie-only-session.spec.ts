import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerPasskeyFor } from '../settings/testing.ts';
import { sessionAnswerPaths, withoutSessionToken } from './cookie-only-session.ts';
import { exposedPaths } from './handler.ts';
import {
	call,
	callHandler,
	cookieOf,
	createPerson,
	createTestAuth,
	jsonOf,
	requestCode,
	uniqueIp,
	type TestAuth
} from './testing.ts';
import { createVirtualAuthenticator } from './virtual-authenticator.ts';

describe('the token of a session', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	/** The token and the whole value of the session cookie that a response sets. */
	function sessionOf(response: Response): { token: string; value: string } {
		const line = response.headers
			.getSetCookie()
			.find((cookie) => cookie.includes('session_token='));
		const value = line?.split(';')[0]?.split('=').slice(1).join('=') ?? '';
		return { token: decodeURIComponent(value).split('.')[0] ?? '', value };
	}

	/** What a script of the page could read of the answer. */
	async function readable(response: Response) {
		const text = await response.text();
		return { text, body: JSON.parse(text) as Record<string, unknown> };
	}

	async function expectCookieOnly(response: Response) {
		expect(response.status).toBe(200);
		const cookie = sessionOf(response);
		expect(cookie.token.length).toBeGreaterThan(16);
		const { text, body } = await readable(response);
		expect(body).not.toHaveProperty('token');
		expect((body.session as Record<string, unknown> | undefined) ?? {}).not.toHaveProperty('token');
		expect(text).not.toContain(cookie.token);
		expect(text).not.toContain(cookie.value);
		expect(text).not.toContain(encodeURIComponent(cookie.value));
		// The cookie still works: it is the session.
		const session = await jsonOf(
			await callHandler(t, '/get-session', { cookie: cookieOf(response) })
		);
		expect(typeof (session.user as { email?: unknown } | null)?.email).toBe('string');
		return body;
	}

	it('are the paths that give one, and all of them are open to the browser', () => {
		expect([...sessionAnswerPaths].sort()).toEqual([
			'/passkey/verify-authentication',
			'/passkey/verify-registration',
			'/sign-in/email-otp'
		]);
		for (const path of sessionAnswerPaths) expect(exposedPaths.has(path), path).toBe(true);
	});

	it('is in the cookie and not in the answer of a sign-in with a code', async () => {
		const person = await createPerson(t);
		const code = await requestCode(t, person.email);
		const response = await call(t, '/sign-in/email-otp', {
			body: { email: person.email, otp: code },
			ip: uniqueIp()
		});
		const body = await expectCookieOnly(response);
		// The rest of the answer is as before.
		expect(body).toMatchObject({ user: { id: person.id, email: person.email } });
	});

	it('is in the cookie and not in the answer of a sign-in with a passkey', async () => {
		const person = await createPerson(t);
		const authenticator = createVirtualAuthenticator(t.origin);
		await registerPasskeyFor(t, person, authenticator, 'Laptop');
		const options = await call(t, '/passkey/generate-authenticate-options');
		const response = await call(t, '/passkey/verify-authentication', {
			cookie: cookieOf(options),
			body: { response: authenticator.authenticate((await jsonOf(options)) as never) }
		});
		const body = await expectCookieOnly(response);
		expect(body).toMatchObject({ user: { id: person.id }, session: { userId: person.id } });
	});

	it('is in the cookie and not in the answer of a registration that starts a session', async () => {
		const person = await createPerson(t);
		const authenticator = createVirtualAuthenticator(t.origin);
		const options = await call(t, '/passkey/generate-register-options', { cookie: person.cookie });
		const response = await call(t, '/passkey/verify-registration', {
			cookie: `${person.cookie}; ${cookieOf(options)}`,
			body: {
				response: authenticator.register((await jsonOf(options)) as never),
				name: 'Phone',
				createSession: true
			}
		});
		const body = await expectCookieOnly(response);
		expect(body).toMatchObject({
			name: 'Phone',
			userId: person.id,
			session: { userId: person.id }
		});
	});

	it('leaves the answer of a registration without a session as it was', async () => {
		const person = await createPerson(t);
		const authenticator = createVirtualAuthenticator(t.origin);
		const options = await call(t, '/passkey/generate-register-options', { cookie: person.cookie });
		const response = await call(t, '/passkey/verify-registration', {
			cookie: `${person.cookie}; ${cookieOf(options)}`,
			body: { response: authenticator.register((await jsonOf(options)) as never), name: 'Key' }
		});
		expect(response.status).toBe(200);
		const { body } = await readable(response);
		expect(body).toMatchObject({
			name: 'Key',
			userId: person.id,
			credentialID: authenticator.credentialId
		});
		expect(body).not.toHaveProperty('token');
	});

	it('does not change what is not an answer with a session: refusals and the other paths', async () => {
		const person = await createPerson(t);
		const refused = await call(t, '/sign-in/email-otp', {
			body: { email: person.email, otp: '000000' },
			ip: uniqueIp()
		});
		expect(refused.status).toBe(400);
		expect((await readable(refused)).body).toEqual({ message: 'Invalid OTP', code: 'INVALID_OTP' });
		expect(refused.headers.getSetCookie()).toEqual([]);

		const asked = await call(t, '/email-otp/send-verification-otp', {
			body: { email: person.email, type: 'sign-in' },
			ip: uniqueIp()
		});
		expect((await readable(asked)).body).toEqual({ success: true });
		const challenge = await call(t, '/passkey/generate-authenticate-options');
		expect((await readable(challenge)).body).toHaveProperty('challenge');
	});

	it('is taken out of a body at the top and in the session, and nothing else is', () => {
		const body = { token: 'a', user: { id: 'u' }, session: { id: 's', token: 'b', userId: 'u' } };
		expect(withoutSessionToken(body)).toEqual({
			user: { id: 'u' },
			session: { id: 's', userId: 'u' }
		});
		// The original is not changed.
		expect(body.token).toBe('a');
		expect(body.session.token).toBe('b');
		expect(withoutSessionToken({ id: 'p', credentialID: 'c' })).toEqual({
			id: 'p',
			credentialID: 'c'
		});
	});
});
