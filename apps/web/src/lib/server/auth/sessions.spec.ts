import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	call,
	callHandler,
	createPerson,
	createTestAuth,
	jsonOf,
	requestCode,
	type TestAuth
} from './testing.ts';

const DAY = 24 * 60 * 60;

describe('sessions', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	const sessionOf = async (cookie: string) =>
		jsonOf(await callHandler(t, '/get-session', { cookie }));

	async function sessionKeys(): Promise<string[]> {
		// The keys of Better Auth's sessions, not those of the counters or the lists of sessions.
		return (await t.redis.keys(`${t.keyPrefix}*`)).filter(
			(key) => !/(code-address|invitation-open):|\||active-sessions/.test(key)
		);
	}

	describe('where they live', () => {
		it('are kept in Redis under the prefix, and not in PostgreSQL', async () => {
			const before = await sessionKeys();
			const person = await createPerson(t);
			expect(await sessionKeys()).toHaveLength(before.length + 1);

			const { rows } = await t.database.pool.query<{ count: number }>(
				'select count(*)::int as count from session'
			);
			expect(rows[0]?.count).toBe(0);
			expect((await sessionOf(person.cookie)).user).toMatchObject({ id: person.id });
		});

		it('are gone when only the keys under the prefix are deleted, and nothing else is lost', async () => {
			const person = await createPerson(t);
			expect((await sessionOf(person.cookie)).user).toMatchObject({ id: person.id });

			const keys = await t.redis.keys(`${t.keyPrefix}*`);
			expect(keys.length).toBeGreaterThan(0);
			await t.redis.del(...keys);

			// Signed out: the session no longer authenticates ...
			expect(await sessionOf(person.cookie)).toBeNull();
			const protectedCall = await callHandler(t, '/list-sessions', { cookie: person.cookie });
			expect(protectedCall.status).toBe(401);

			// ... while the database is intact ...
			const { rows } = await t.database.pool.query<{ email: string }>(
				'select email from "user" where id = $1',
				[person.id]
			);
			expect(rows).toEqual([{ email: person.email }]);

			// ... and the person can sign in again with a code.
			const otp = await requestCode(t, person.email);
			const response = await call(t, '/sign-in/email-otp', {
				body: { email: person.email, otp }
			});
			expect(response.status).toBe(200);
		});
	});

	describe('how long they last', () => {
		it('are valid for thirty days', async () => {
			const person = await createPerson(t);
			const cookie = person.cookie;
			const response = await callHandler(t, '/get-session', { cookie });
			const session = (await jsonOf(response)) as { session: { expiresAt: string } };
			const left = (new Date(session.session.expiresAt).getTime() - Date.now()) / 1000;
			expect(left).toBeGreaterThan(30 * DAY - 60);
			expect(left).toBeLessThanOrEqual(30 * DAY);
		});

		it('carry a cookie that lasts thirty days', async () => {
			const email = (await createPerson(t)).email;
			const otp = await requestCode(t, email);
			const response = await call(t, '/sign-in/email-otp', {
				body: { email, otp }
			});
			const cookie = response.headers
				.getSetCookie()
				.find((line) => line.startsWith('better-auth.session_token='));
			expect(cookie).toMatch(/Max-Age=2592000/);
		});

		it('are renewed when used after a day, so they slide', async () => {
			const person = await createPerson(t);
			const token = decodeURIComponent(person.cookie.split('=')[1]?.split('.')[0] ?? '');
			const stored = JSON.parse((await t.storage.get(token)) ?? 'null') as {
				session: { expiresAt: string };
			};
			// A session last renewed two days ago expires in 28 days.
			const aged = new Date(Date.now() + 28 * DAY * 1000).toISOString();
			stored.session.expiresAt = aged;
			await t.storage.set(token, JSON.stringify(stored), 28 * DAY);

			const response = await callHandler(t, '/get-session', { cookie: person.cookie });
			const session = (await jsonOf(response)) as { session: { expiresAt: string } };
			const left = (new Date(session.session.expiresAt).getTime() - Date.now()) / 1000;
			expect(left).toBeGreaterThan(30 * DAY - 60);
			// A fresh cookie goes with the renewed session.
			expect(response.headers.getSetCookie().join('\n')).toMatch(/better-auth\.session_token=/);
		});

		it('are not renewed when used within a day', async () => {
			const person = await createPerson(t);
			const first = (await jsonOf(
				await callHandler(t, '/get-session', { cookie: person.cookie })
			)) as {
				session: { expiresAt: string };
			};
			const second = (await jsonOf(
				await callHandler(t, '/get-session', { cookie: person.cookie })
			)) as {
				session: { expiresAt: string };
			};
			expect(second.session.expiresAt).toBe(first.session.expiresAt);
		});
	});

	describe('how the cookie is set', () => {
		const sessionCookie = (person: { setCookie: string[] }, name: string) =>
			person.setCookie.find((line) => line.startsWith(`${name}=`)) ?? '';

		it('is HttpOnly and SameSite=Lax, and not Secure on an http origin', async () => {
			const person = await createPerson(t);
			const line = sessionCookie(person, 'better-auth.session_token');
			expect(line).toMatch(/;\s*HttpOnly/i);
			expect(line).toMatch(/;\s*SameSite=Lax/i);
			expect(line).toMatch(/;\s*Path=\//i);
			expect(line).not.toMatch(/;\s*Secure/i);
		});

		it('is Secure on an https origin', async () => {
			const secure = await createTestAuth({ origin: 'https://teach.example.org' });
			try {
				const person = await createPerson(secure);
				const line = sessionCookie(person, '__Secure-better-auth.session_token');
				expect(line).toMatch(/;\s*Secure/i);
				expect(line).toMatch(/;\s*HttpOnly/i);
				expect(line).toMatch(/;\s*SameSite=Lax/i);
				const response = await callHandler(secure, '/get-session', { cookie: person.cookie });
				expect(((await response.json()) as { user: { id: string } }).user.id).toBe(person.id);
			} finally {
				await secure.cleanup();
			}
		});
	});

	describe('signing out and revoking', () => {
		it('ends the session on sign-out', async () => {
			const person = await createPerson(t);
			const response = await callHandler(t, '/sign-out', {
				method: 'POST',
				body: {},
				cookie: person.cookie
			});
			expect(response.status).toBe(200);
			expect(await sessionOf(person.cookie)).toBeNull();
		});

		it('lists the sessions of a person and ends the others', async () => {
			const person = await createPerson(t);
			// A second sign-in, by code.
			const otp = await requestCode(t, person.email);
			const second = await call(t, '/sign-in/email-otp', {
				body: { email: person.email, otp }
			});
			const secondCookie = second.headers
				.getSetCookie()
				.map((line) => line.split(';')[0])
				.join('; ');

			const listed = (await (
				await callHandler(t, '/list-sessions', { cookie: person.cookie })
			).json()) as unknown[];
			expect(listed).toHaveLength(2);

			const revoked = await callHandler(t, '/revoke-other-sessions', {
				method: 'POST',
				body: {},
				cookie: secondCookie
			});
			expect(revoked.status).toBe(200);
			expect(await sessionOf(person.cookie)).toBeNull();
			expect((await sessionOf(secondCookie)).user).toMatchObject({ id: person.id });
		});
	});
});
