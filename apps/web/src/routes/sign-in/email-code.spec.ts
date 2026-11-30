import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBrowserFetch } from '#lib/server/auth/browser-fetch.ts';
import { codeAttempts } from '#lib/server/auth/rate-limit.ts';
import {
	codeIn,
	createPerson,
	createTestAuth,
	uniqueEmail,
	type TestAuth
} from '#lib/server/auth/testing.ts';
import { requestCode, signInWithCode } from './email-code.ts';

function answers(...replies: (Response | Error)[]) {
	const sent: { url: string; body: unknown }[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn((url: string, init: RequestInit) => {
			sent.push({ url, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined });
			const reply = replies.shift();
			if (reply === undefined) return Promise.reject(new Error('No answer was prepared'));
			return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
		})
	);
	return sent;
}

afterEach(() => vi.unstubAllGlobals());

describe('asking for a code', () => {
	it('posts the address for the sign-in type and succeeds on any 200', async () => {
		const sent = answers(Response.json({ success: true }));
		expect(await requestCode('anna@example.org')).toEqual({ ok: true });
		expect(sent).toEqual([
			{
				url: '/api/auth/email-otp/send-verification-otp',
				body: { email: 'anna@example.org', type: 'sign-in' }
			}
		]);
	});

	it('says when to try again after a rate limit', async () => {
		answers(Response.json({ message: 'x' }, { status: 429, headers: { 'x-retry-after': '900' } }));
		expect(await requestCode('anna@example.org')).toEqual({
			ok: false,
			reason: 'rate_limited',
			retryAfterSeconds: 900
		});
	});

	it('tells an address that is no address from other failures', async () => {
		answers(Response.json({ code: 'INVALID_EMAIL', message: 'x' }, { status: 400 }));
		expect(await requestCode('anna')).toEqual({ ok: false, reason: 'invalid_email' });
		answers(Response.json({}, { status: 500 }));
		expect(await requestCode('anna@example.org')).toEqual({ ok: false, reason: 'failed' });
		answers(new TypeError('Failed to fetch'));
		expect(await requestCode('anna@example.org')).toEqual({ ok: false, reason: 'failed' });
	});
});

describe('signing in with a code', () => {
	it('posts the address and the code', async () => {
		const sent = answers(Response.json({ token: 't', user: {} }));
		expect(await signInWithCode('anna@example.org', '123456')).toEqual({ ok: true });
		expect(sent).toEqual([
			{
				url: '/api/auth/sign-in/email-otp',
				body: { email: 'anna@example.org', otp: '123456' }
			}
		]);
	});

	it('names what went wrong', async () => {
		const refusals: [Response, string][] = [
			[Response.json({ code: 'INVALID_OTP' }, { status: 400 }), 'wrong_code'],
			[Response.json({ code: 'OTP_EXPIRED' }, { status: 400 }), 'wrong_code'],
			[Response.json({ code: 'TOO_MANY_ATTEMPTS' }, { status: 403 }), 'too_many_attempts'],
			[Response.json({}, { status: 429 }), 'rate_limited'],
			[Response.json({ code: 'INVALID_ORIGIN' }, { status: 403 }), 'failed'],
			[Response.json({}, { status: 500 }), 'failed']
		];
		for (const [response, reason] of refusals) {
			answers(response);
			expect(await signInWithCode('anna@example.org', '123456')).toMatchObject({
				ok: false,
				reason
			});
		}
	});
});

// The same calls against the real handler: the codes and statuses above are the ones it sends.
describe('against the server', () => {
	async function setUp(): Promise<{ t: TestAuth; browser: ReturnType<typeof createBrowserFetch> }> {
		const t = await createTestAuth();
		const browser = createBrowserFetch(t);
		vi.stubGlobal('fetch', browser.fetch);
		return { t, browser };
	}
	let cleanup: (() => Promise<void>) | undefined;
	afterEach(async () => {
		await cleanup?.();
		cleanup = undefined;
	});

	it('signs a person in with the code from the mail, and a code works once', async () => {
		const { t, browser } = await setUp();
		cleanup = t.cleanup;
		const person = await createPerson(t);
		const before = t.mailer.sent.length;

		expect(await requestCode(person.email)).toEqual({ ok: true });
		const code = codeIn((await t.mailer.waitFor(before + 1))[before]);

		expect(await signInWithCode(person.email, code)).toEqual({ ok: true });
		expect([...browser.cookies.keys()].join()).toMatch(/session_token/);
		expect(await signInWithCode(person.email, code)).toMatchObject({ reason: 'wrong_code' });
	});

	it('answers the same for an address without an account, and sends no mail', async () => {
		const { t } = await setUp();
		cleanup = t.cleanup;
		const before = t.mailer.sent.length;
		expect(await requestCode(uniqueEmail('nobody'))).toEqual({ ok: true });
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(t.mailer.sent).toHaveLength(before);
	});

	it(`takes ${codeAttempts} wrong codes, and only the next one shows that the address is known`, async () => {
		const { t } = await setUp();
		cleanup = t.cleanup;
		const person = await createPerson(t);
		const unknown = uniqueEmail('nobody');
		await requestCode(person.email);
		await requestCode(unknown);

		for (let attempt = 1; attempt <= codeAttempts; attempt++) {
			expect(await signInWithCode(person.email, '000000'), `known ${attempt}`).toMatchObject({
				reason: 'wrong_code'
			});
			expect(await signInWithCode(unknown, '000000'), `unknown ${attempt}`).toMatchObject({
				reason: 'wrong_code'
			});
		}
		// The page never sends this attempt: it counts for itself and stops after the last one,
		// so that it does not tell the two addresses apart.
		expect(await signInWithCode(person.email, '000000')).toMatchObject({
			reason: 'too_many_attempts'
		});
		expect(await signInWithCode(unknown, '000000')).toMatchObject({ reason: 'wrong_code' });
	});

	it('refuses the fourth code in fifteen minutes and says how long to wait', async () => {
		const { t } = await setUp();
		cleanup = t.cleanup;
		const email = uniqueEmail('limited');
		for (let request = 0; request < 3; request++)
			expect(await requestCode(email)).toEqual({ ok: true });
		expect(await requestCode(email)).toEqual({
			ok: false,
			reason: 'rate_limited',
			retryAfterSeconds: 900
		});
	});

	it('does not take what is no address', async () => {
		const { t } = await setUp();
		cleanup = t.cleanup;
		expect(await requestCode('not an address')).toEqual({ ok: false, reason: 'invalid_email' });
	});
});
