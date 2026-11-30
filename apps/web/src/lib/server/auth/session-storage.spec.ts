import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerPasskeyFor } from '../settings/testing.ts';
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

// docs/05: sessions live in Redis and the table `session` in PostgreSQL stays empty, so that
// no token is ever kept there. One-time codes are kept in PostgreSQL, and Redis holds a copy
// that is read first and is not needed.

const DAY = 24 * 60 * 60;

describe('where a session is kept', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	const sessionRows = async () =>
		(await t.database.pool.query<{ n: number }>('select count(*)::int as n from session')).rows[0]
			?.n;
	const tokenOf = (cookie: string) =>
		decodeURIComponent(cookie.split('session_token=')[1]?.split(';')[0] ?? '').split('.')[0] ?? '';

	it('is Redis, for every way a session starts and ends, and PostgreSQL never holds one', async () => {
		// Starting with an invitation.
		const person = await createPerson(t);
		expect(await sessionRows()).toBe(0);

		// With a code.
		const code = await requestCode(t, person.email);
		const byCode = await call(t, '/sign-in/email-otp', {
			body: { email: person.email, otp: code },
			ip: uniqueIp()
		});
		expect(byCode.status).toBe(200);

		// With a passkey, and by registering one with a session.
		const authenticator = createVirtualAuthenticator(t.origin);
		await registerPasskeyFor(t, person, authenticator, 'Laptop');
		const options = await call(t, '/passkey/generate-authenticate-options');
		const byPasskey = await call(t, '/passkey/verify-authentication', {
			cookie: cookieOf(options),
			body: { response: authenticator.authenticate((await jsonOf(options)) as never) }
		});
		expect(byPasskey.status).toBe(200);
		const another = createVirtualAuthenticator(t.origin);
		const registration = await call(t, '/passkey/generate-register-options', {
			cookie: person.cookie
		});
		const withSession = await call(t, '/passkey/verify-registration', {
			cookie: `${person.cookie}; ${cookieOf(registration)}`,
			body: {
				response: another.register((await jsonOf(registration)) as never),
				createSession: true
			}
		});
		expect(withSession.status).toBe(200);
		expect(await sessionRows()).toBe(0);

		// Each session is in Redis, under its token, for the thirty days that it lasts, and the
		// person has a list of them.
		const cookies = [person.cookie, cookieOf(byCode), cookieOf(byPasskey), cookieOf(withSession)];
		for (const cookie of cookies) {
			const token = tokenOf(cookie);
			expect(token.length, cookie).toBeGreaterThan(16);
			const ttl = await t.redis.ttl(`${t.keyPrefix}${token}`);
			expect(ttl).toBeGreaterThan(29 * DAY);
			expect(ttl).toBeLessThanOrEqual(30 * DAY);
		}
		const list = JSON.parse(
			(await t.redis.get(`${t.keyPrefix}active-sessions-${person.id}`)) ?? '[]'
		) as { token: string }[];
		expect(list.map((entry) => entry.token).sort()).toEqual(cookies.map(tokenOf).sort());

		// Ending them does not write one either.
		await callHandler(t, '/revoke-other-sessions', { cookie: person.cookie, body: {} });
		await callHandler(t, '/sign-out', { cookie: person.cookie, body: {} });
		expect(await sessionRows()).toBe(0);
		expect(await t.redis.exists(`${t.keyPrefix}${tokenOf(person.cookie)}`)).toBe(0);
	});
});

describe('where a one-time code is kept', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	const redisKey = (email: string) => `${t.keyPrefix}verification:sign-in-otp-${email}`;
	const stored = async (email: string) =>
		(
			await t.database.pool.query<{ value: string; seconds: number }>(
				'select value, extract(epoch from expires_at - now())::int as seconds from verification where identifier = $1',
				[`sign-in-otp-${email}`]
			)
		).rows;
	const signIn = (email: string, otp: string) =>
		call(t, '/sign-in/email-otp', { body: { email, otp }, ip: uniqueIp() });

	it('is a row in PostgreSQL and a copy in Redis for the ten minutes it is valid, and neither holds the code', async () => {
		const person = await createPerson(t);
		const code = await requestCode(t, person.email);

		const [row] = await stored(person.email);
		expect(row?.seconds).toBeGreaterThan(590);
		expect(row?.seconds).toBeLessThanOrEqual(600);
		expect(row?.value).not.toContain(code);

		const copy = JSON.parse((await t.redis.get(redisKey(person.email))) ?? 'null') as {
			value: string;
			identifier: string;
		};
		expect(copy.value).toBe(row?.value);
		expect(copy.identifier).toBe(`sign-in-otp-${person.email}`);
		expect(JSON.stringify(copy)).not.toContain(code);
		const ttl = await t.redis.ttl(redisKey(person.email));
		expect(ttl).toBeGreaterThan(590);
		expect(ttl).toBeLessThanOrEqual(600);

		// A wrong attempt changes both.
		const wrong = code === '000000' ? '000001' : '000000';
		await signIn(person.email, wrong);
		const [after] = await stored(person.email);
		expect(after?.value.endsWith(':1')).toBe(true);
		const copyAfter = JSON.parse((await t.redis.get(redisKey(person.email))) ?? 'null') as {
			value: string;
		};
		expect(copyAfter.value).toBe(after?.value);

		// Using the code ends both.
		expect((await signIn(person.email, code)).status).toBe(200);
		expect(await stored(person.email)).toEqual([]);
		expect(await t.redis.exists(redisKey(person.email))).toBe(0);
	});

	it('is only a cache in Redis: without the copy the code works, and the copy alone is not a code', async () => {
		const person = await createPerson(t);
		const code = await requestCode(t, person.email);
		await t.redis.del(redisKey(person.email));
		const copyless = await signIn(person.email, code);
		expect(copyless.status).toBe(200);

		const other = await createPerson(t);
		const otherCode = await requestCode(t, other.email);
		await t.database.pool.query('delete from verification where identifier = $1', [
			`sign-in-otp-${other.email}`
		]);
		expect(await t.redis.exists(redisKey(other.email))).toBe(1);
		expect((await signIn(other.email, otherCode)).status).toBe(400);
	});
});
