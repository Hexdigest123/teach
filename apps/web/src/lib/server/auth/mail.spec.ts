import { parseEnv } from '@teach/config';
import { acceptInvitation, findInvitationByToken } from '@teach/db';
import { createMailer, type Mailer } from '@teach/mail';
import { extractCode, extractLink, waitForMessage } from '@teach/mail/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootstrapFirstAdmin } from './bootstrap.ts';
import { createAuthServices } from './config.ts';
import { call, createPerson, createTestAuth, uniqueEmail, type TestAuth } from './testing.ts';

// These tests send mail over SMTP to Mailpit, which `bun run infra:up` and the CI
// workflow provide, and read it back through Mailpit's API.
describe('mail through the real mailer', () => {
	let t: TestAuth;
	let mailer: Mailer;

	beforeAll(async () => {
		const env = parseEnv(process.env, [
			'SMTP_HOST',
			'SMTP_PORT',
			'SMTP_SECURE',
			'SMTP_USER',
			'SMTP_PASS',
			'MAIL_FROM'
		]);
		mailer = createMailer({
			host: env.SMTP_HOST,
			port: env.SMTP_PORT,
			secure: env.SMTP_SECURE,
			user: env.SMTP_USER,
			pass: env.SMTP_PASS,
			from: env.MAIL_FROM
		});
		const base = await createTestAuth();
		// The same instance, with the real mailer in place of the recording one.
		t = {
			...base,
			...createAuthServices({
				db: base.database.db,
				redis: base.redis,
				mailer,
				origin: base.origin,
				secret: base.secret,
				keyPrefix: base.keyPrefix
			}),
			cleanup: base.cleanup
		};
	});
	afterAll(async () => {
		mailer.close();
		await t.cleanup();
	});

	it('delivers the sign-in code to Mailpit, in the language of the person, and it signs them in', async () => {
		const person = await createPerson(t, { email: uniqueEmail('real-mail') });
		await call(t, '/update-user', { cookie: person.cookie, body: { locale: 'en' } });

		const since = new Date();
		const asked = await call(t, '/email-otp/send-verification-otp', {
			body: { email: person.email, type: 'sign-in' }
		});
		expect(asked.status).toBe(200);

		const message = await waitForMessage(person.email, { since, subject: /code/i });
		expect(message.locale).toBe('en');
		const code = extractCode(message);
		expect(code).toMatch(/^\d{6}$/);

		const response = await call(t, '/sign-in/email-otp', {
			body: { email: person.email, otp: code }
		});
		expect(response.status).toBe(200);
	});

	it('delivers the invitation of the first admin, and its link opens that invitation', async () => {
		const adminEmail = uniqueEmail('first-admin');
		const since = new Date();
		const outcome = await bootstrapFirstAdmin({
			db: t.database.db,
			mailer,
			origin: t.origin,
			adminEmail,
			now: new Date()
		});
		expect(outcome).toBe('invited');

		const message = await waitForMessage(adminEmail, { since });
		expect(message.locale).toBe('de');
		const link = extractLink(message, { startsWith: `${t.origin}/invite/` });
		const token = link.slice(`${t.origin}/invite/`.length).split(/[?#\s]/)[0] ?? '';

		const found = await findInvitationByToken(t.database.db, token, new Date());
		expect(found).toMatchObject({ email: adminEmail, role: 'admin', status: 'pending' });
		const { user } = await acceptInvitation(t.database.db, token, new Date());
		expect(user).toMatchObject({ email: adminEmail, role: 'admin' });
	});
});
