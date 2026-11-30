import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { codeAttempts, codeValidMinutes } from './rate-limit.ts';
import {
	call,
	callHandler,
	codeIn,
	createPerson,
	createTestAuth,
	jsonOf,
	requestCode as requestCodeFor,
	uniqueIp,
	type TestAuth,
	type TestPerson
} from './testing.ts';

describe('signing in with a code from the mail', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	const requestCode = (email: string, ip?: string) => requestCodeFor(t, email, ip);
	const signIn = (email: string, otp: string, ip = uniqueIp()) =>
		call(t, '/sign-in/email-otp', { body: { email, otp }, ip });

	it('mails a six-digit code that is valid for ten minutes, in the language of the person', async () => {
		const german = await createPerson(t);
		const english = await createPerson(t);
		await callHandler(t, '/update-user', { cookie: english.cookie, body: { locale: 'en' } });

		await requestCode(german.email);
		await requestCode(english.email);

		const [first, second] = t.mailer.sent.slice(-2);
		expect(first).toMatchObject({
			kind: 'sign-in-code',
			to: german.email,
			locale: 'de',
			data: { expiresInMinutes: codeValidMinutes }
		});
		expect(second).toMatchObject({ to: english.email, locale: 'en' });
		expect(codeIn(first)).toMatch(/^\d{6}$/);
		expect(codeValidMinutes).toBe(10);
	});

	it('signs the person in and starts a session', async () => {
		const person = await createPerson(t);
		const code = await requestCode(person.email);

		const response = await signIn(person.email, code);
		expect(response.status).toBe(200);
		const cookie = response.headers
			.getSetCookie()
			.map((line) => line.split(';')[0])
			.join('; ');
		const session = await jsonOf(await callHandler(t, '/get-session', { cookie }));
		expect(session).toMatchObject({ user: { id: person.id, email: person.email } });
	});

	it('takes the address in any case', async () => {
		const person = await createPerson(t);
		const code = await requestCode(person.email.toUpperCase());
		const response = await signIn(person.email.toUpperCase(), code);
		expect(response.status).toBe(200);
	});

	it('works once: the same code does not sign in twice', async () => {
		const person = await createPerson(t);
		const code = await requestCode(person.email);
		expect((await signIn(person.email, code)).status).toBe(200);
		expect((await signIn(person.email, code)).ok).toBe(false);
	});

	it('does not keep the code readable in the database', async () => {
		const person = await createPerson(t);
		const code = await requestCode(person.email);
		const { rows } = await t.database.pool.query<{ value: string }>(
			'select value from verification where identifier = $1',
			[`sign-in-otp-${person.email}`]
		);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.value).not.toContain(code);
	});

	it('invalidates the earlier code when a new one is requested', async () => {
		const person = await createPerson(t);
		const first = await requestCode(person.email);
		const second = await requestCode(person.email);
		if (first !== second) expect((await signIn(person.email, first)).ok).toBe(false);
		expect((await signIn(person.email, second)).status).toBe(200);
	});

	it('refuses a wrong code and says so', async () => {
		const person = await createPerson(t);
		const code = await requestCode(person.email);
		const wrong = code === '000000' ? '000001' : '000000';
		const response = await signIn(person.email, wrong);
		expect(response.status).toBe(400);
		expect(await jsonOf(response)).toMatchObject({ code: 'INVALID_OTP' });
	});

	it(`allows ${codeAttempts} attempts per code and refuses the next, even with the right code`, async () => {
		const person = await createPerson(t);
		const code = await requestCode(person.email);
		const wrong = code === '000000' ? '000001' : '000000';

		for (let attempt = 1; attempt <= codeAttempts; attempt++) {
			expect((await signIn(person.email, wrong)).status, `attempt ${attempt}`).toBe(400);
		}
		// Refused as any wrong code is: that the code is used up is not told to the client.
		const sixth = await signIn(person.email, code);
		expect(sixth.status).toBe(400);
		expect(await jsonOf(sixth)).toMatchObject({ code: 'INVALID_OTP' });
		expect(sixth.headers.getSetCookie()).toEqual([]);
		// The code is gone, so it does not sign in later either.
		const seventh = await signIn(person.email, code);
		expect(seventh.status).toBe(400);
		expect(seventh.headers.getSetCookie()).toEqual([]);
	});

	it('counts attempts per code: a new code starts again', async () => {
		const person = await createPerson(t);
		const first = await requestCode(person.email);
		const wrong = first === '000000' ? '000001' : '000000';
		for (let attempt = 0; attempt < codeAttempts; attempt++) await signIn(person.email, wrong);
		expect((await signIn(person.email, first)).status).toBe(400);

		const second = await requestCode(person.email);
		expect((await signIn(person.email, second)).status).toBe(200);
	});

	it('refuses an expired code', async () => {
		const person = await createPerson(t);
		const code = await requestCode(person.email);
		await t.database.pool.query(
			"update verification set expires_at = now() - interval '1 second' where identifier = $1",
			[`sign-in-otp-${person.email}`]
		);
		// Better Auth drops an expired code when it looks for it, so this reads as an
		// invalid code; either way the answer is a refusal and no session.
		const response = await signIn(person.email, code);
		expect(response.status).toBe(400);
		expect(response.headers.getSetCookie()).toEqual([]);
	});

	it('sets the expiry of a code ten minutes ahead', async () => {
		const person = await createPerson(t);
		await requestCode(person.email);
		const { rows } = await t.database.pool.query<{ seconds: number }>(
			'select extract(epoch from (expires_at - now()))::int as seconds from verification where identifier = $1',
			[`sign-in-otp-${person.email}`]
		);
		expect(rows[0]?.seconds).toBeGreaterThan(590);
		expect(rows[0]?.seconds).toBeLessThanOrEqual(600);
	});

	it('answers a request for an unknown address exactly as for a known one', async () => {
		const person: TestPerson = await createPerson(t);
		const known = await call(t, '/email-otp/send-verification-otp', {
			body: { email: person.email, type: 'sign-in' }
		});
		const unknown = await call(t, '/email-otp/send-verification-otp', {
			body: { email: 'nobody.at.all@example.org', type: 'sign-in' }
		});
		expect(unknown.status).toBe(known.status);
		expect(await jsonOf(unknown)).toEqual(await jsonOf(known));
	});

	it('is not held up by the mail server, and a failed send does not fail the request', async () => {
		const person = await createPerson(t);
		t.mailer.failNext(new Error('the mail server is down'));
		const response = await call(t, '/email-otp/send-verification-otp', {
			body: { email: person.email, type: 'sign-in' }
		});
		expect(response.status).toBe(200);
		expect(await jsonOf(response)).toEqual({ success: true });
	});

	it('logs a code that could not be sent without the address or the code, and writes it down', async () => {
		const person = await createPerson(t);
		const logged: string[] = [];
		const spy = vi.spyOn(console, 'error').mockImplementation((...lines: unknown[]) => {
			logged.push(lines.map(String).join(' '));
		});
		try {
			t.mailer.failNext(new Error(`The address ${person.email} was refused`));
			const response = await call(t, '/email-otp/send-verification-otp', {
				body: { email: person.email, type: 'sign-in' }
			});
			expect(response.status).toBe(200);

			const entry = async () =>
				(
					await t.database.pool.query<{ detail: Record<string, unknown> }>(
						"select detail from audit_log where action = 'auth.mail.failed' and actor_id = $1",
						[person.id]
					)
				).rows;
			await vi.waitFor(async () => expect(await entry()).toHaveLength(1));
			expect((await entry())[0]?.detail).toMatchObject({ kind: 'sign-in-code', reason: 'Error' });
			expect(JSON.stringify(await entry())).not.toContain(person.email);

			const text = logged.join('\n');
			expect(text).toContain('security_mail_failed');
			expect(text).toContain('sign-in-code');
			expect(text).not.toContain(person.email);
			expect(text).not.toContain(person.email.split('@')[0] ?? '');
			// The person asks again, and gets the mail.
			expect((await requestCode(person.email)).length).toBe(6);
		} finally {
			spy.mockRestore();
		}
	});

	it('sends a code only for the sign-in type', async () => {
		const person = await createPerson(t);
		const before = t.mailer.sent.length;
		await call(t, '/email-otp/send-verification-otp', {
			body: { email: person.email, type: 'forget-password' }
		});
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(t.mailer.sent).toHaveLength(before);
	});
});
