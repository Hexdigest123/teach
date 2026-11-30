import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	callHandler,
	createPerson,
	createTestAuth,
	jsonOf,
	uniqueEmail,
	uniqueIp,
	type TestAuth
} from './testing.ts';

/**
 * An address without an invitation gets an account by no route. These tests
 * call the handler of Better Auth itself, past the front door that blocks
 * paths, so that each one proves the gate behind it: no request to any
 * endpoint that could create a user leaves a row in `user`.
 */
describe('the gate: no account without an invitation', () => {
	let t: TestAuth;

	async function rows(table: 'user' | 'account' | 'session' | 'passkey'): Promise<number> {
		const result = await t.database.pool.query<{ count: number }>(
			`select count(*)::int as count from "${table}"`
		);
		return result.rows[0]?.count ?? -1;
	}

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	// Only the invitations in this block add users, and each test asserts the count it expects.
	async function expectNoAccounts(): Promise<void> {
		expect(await rows('user')).toBe(0);
		expect(await rows('account')).toBe(0);
		expect(await rows('session')).toBe(0);
		expect(await rows('passkey')).toBe(0);
	}

	describe('through the endpoints of Better Auth', () => {
		const stranger = uniqueEmail('stranger');

		it('refuses sign-up by email and password', async () => {
			const response = await callHandler(t, '/sign-up/email', {
				body: { email: stranger, password: 'correct horse battery staple', name: 'Eve' }
			});
			expect(response.ok).toBe(false);
			await expectNoAccounts();
		});

		it('refuses sign-in by email and password for an address that has no account', async () => {
			const response = await callHandler(t, '/sign-in/email', {
				body: { email: stranger, password: 'correct horse battery staple' }
			});
			expect(response.ok).toBe(false);
			await expectNoAccounts();
		});

		it('refuses social sign-in and its callback', async () => {
			const social = await callHandler(t, '/sign-in/social', { body: { provider: 'github' } });
			expect(social.ok).toBe(false);
			const callback = await callHandler(t, '/callback/github?code=x&state=y');
			expect(callback.status).toBeGreaterThanOrEqual(300);
			await expectNoAccounts();
		});

		it('sends no code to an address without an account, and answers as for one with an account', async () => {
			const response = await callHandler(t, '/email-otp/send-verification-otp', {
				body: { email: stranger, type: 'sign-in' }
			});
			expect(response.status).toBe(200);
			expect(await jsonOf(response)).toEqual({ success: true });
			// Give a background send the time it would need.
			await new Promise((resolve) => setTimeout(resolve, 100));
			expect(t.mailer.sent).toEqual([]);
			await expectNoAccounts();
		});

		it('does not create an account when a code is guessed for an address without one', async () => {
			for (const otp of ['000000', '123456']) {
				const response = await callHandler(t, '/sign-in/email-otp', {
					body: { email: stranger, otp }
				});
				expect(response.ok).toBe(false);
			}
			await expectNoAccounts();
		});

		it('creates no account even when the code is right', async () => {
			// The server-only API issues a valid code without sending it, which is
			// what a leaked or intercepted code would be.
			const otp = await t.auth.api.createVerificationOTP({
				body: { email: stranger, type: 'sign-in' }
			});
			expect(otp).toMatch(/^\d{6}$/);

			const response = await callHandler(t, '/sign-in/email-otp', {
				body: { email: stranger, otp }
			});
			expect(response.ok).toBe(false);
			expect(response.headers.getSetCookie()).toEqual([]);
			await expectNoAccounts();
		});

		it.each(['email-verification', 'forget-password'] as const)(
			'sends no code of type %s, and creates no account',
			async (type) => {
				const response = await callHandler(t, '/email-otp/send-verification-otp', {
					body: { email: stranger, type }
				});
				expect(response.status).toBe(200);
				await new Promise((resolve) => setTimeout(resolve, 100));
				expect(t.mailer.sent).toEqual([]);
				await expectNoAccounts();
			}
		);

		it.each([
			['/email-otp/verify-email', { email: stranger, otp: '123456' }],
			['/email-otp/check-verification-otp', { email: stranger, otp: '123456', type: 'sign-in' }],
			['/email-otp/reset-password', { email: stranger, otp: '123456', password: 'x'.repeat(16) }],
			['/email-otp/request-password-reset', { email: stranger }],
			['/forget-password/email-otp', { email: stranger }],
			['/email-otp/request-email-change', { newEmail: stranger }],
			['/email-otp/change-email', { newEmail: stranger, otp: '123456' }],
			['/request-password-reset', { email: stranger }],
			['/send-verification-email', { email: stranger }]
		])('creates no account through %s', async (path, body) => {
			await callHandler(t, path, { body });
			await expectNoAccounts();
		});

		it('refuses to register a passkey without a session', async () => {
			const options = await callHandler(t, '/passkey/generate-register-options');
			expect(options.status).toBe(401);
			const verify = await callHandler(t, '/passkey/verify-registration', {
				body: {
					response: {
						id: 'x',
						rawId: 'x',
						type: 'public-key',
						response: {},
						clientExtensionResults: {}
					}
				}
			});
			expect(verify.status).toBe(401);
			await expectNoAccounts();
		});

		it('refuses a passkey sign-in for a credential nobody registered', async () => {
			const options = await callHandler(t, '/passkey/generate-authenticate-options');
			expect(options.status).toBe(200);
			const verify = await callHandler(t, '/passkey/verify-authentication', {
				body: {
					response: {
						id: 'unknown',
						rawId: 'unknown',
						type: 'public-key',
						response: {},
						clientExtensionResults: {}
					}
				}
			});
			expect(verify.ok).toBe(false);
			await expectNoAccounts();
		});
	});

	describe('through the code that holds the auth object', () => {
		const stranger = uniqueEmail('stranger');

		it('refuses the sign-up of the server API', async () => {
			await expect(
				t.auth.api.signUpEmail({ body: { email: stranger, password: 'x'.repeat(16), name: 'Eve' } })
			).rejects.toThrow();
			await expectNoAccounts();
		});

		it('refuses a user that the internal adapter is asked to create', async () => {
			await expect(
				t.auth.$context.then((context) =>
					context.internalAdapter.createUser(
						{ email: stranger, name: 'Eve', emailVerified: true },
						{ method: 'email-otp' }
					)
				)
			).rejects.toMatchObject({ body: { code: 'ACCOUNTS_BY_INVITATION_ONLY' } });
			await expectNoAccounts();
		});

		it('refuses a user that an OAuth sign-in would create', async () => {
			await expect(
				t.auth.$context.then((context) =>
					context.internalAdapter.createOAuthUser(
						{ email: stranger, name: 'Eve', emailVerified: true },
						{ providerId: 'github', accountId: '1' }
					)
				)
			).rejects.toThrow();
			await expectNoAccounts();
		});
	});

	describe('the endpoint of the invitation plugin', () => {
		it('has no HTTP route, whatever its path is guessed to be', async () => {
			for (const path of [
				'/accept-invitation',
				'/acceptInvitation',
				'/invitation/accept',
				'/invitation/accept-invitation'
			]) {
				const response = await callHandler(t, path, { body: { token: 'anything' } });
				expect(response.status).toBe(404);
			}
			await expectNoAccounts();
		});

		it('refuses a token that was never issued', async () => {
			await expect(
				t.auth.api.acceptInvitation({
					body: { token: 'never-issued', name: 'Test Person' },
					headers: new Headers({ 'x-teach-client-ip': uniqueIp() })
				})
			).rejects.toMatchObject({ body: { code: 'INVITATION_NOT_FOUND' } });
			await expectNoAccounts();
		});
	});

	describe('and then with an invited person in the database', () => {
		it('lets a person change their language and time zone, and nothing that grants more', async () => {
			const person = await createPerson(t);
			const update = await callHandler(t, '/update-user', {
				cookie: person.cookie,
				body: { locale: 'en', timeZone: 'Europe/Berlin', name: 'Ada' }
			});
			expect(update.status).toBe(200);
			const session = await jsonOf(await callHandler(t, '/get-session', { cookie: person.cookie }));
			expect(session).toMatchObject({
				user: { name: 'Ada', locale: 'en', timeZone: 'Europe/Berlin', role: 'member' }
			});
		});

		it.each([
			['a role', { role: 'admin' }],
			['an address', { email: 'someone.else@example.org' }],
			['an email that counts as verified', { emailVerified: false }],
			['an unknown language', { locale: 'fr' }],
			['an unknown time zone', { timeZone: 'Mars/Olympus' }]
		])('refuses an update that sets %s', async (_, body) => {
			const person = await createPerson(t);
			const response = await callHandler(t, '/update-user', { cookie: person.cookie, body });
			expect(response.ok).toBe(false);

			const [row] = (
				await t.database.pool.query<{
					role: string;
					email: string;
					locale: string;
					time_zone: string;
				}>('select role, email, locale, time_zone from "user" where id = $1', [person.id])
			).rows;
			expect(row).toMatchObject({
				role: 'member',
				email: person.email,
				locale: 'de',
				time_zone: 'UTC'
			});
		});
	});
});
