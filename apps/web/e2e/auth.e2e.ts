import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';

// Needs the Compose stack: PostgreSQL, Redis and Mailpit must be running.

/** An address of the client that no other test uses; the server reads it from X-Forwarded-For. */
function ownAddress(): Record<string, string> {
	const n = Math.floor(Math.random() * 2 ** 24);
	return { 'x-forwarded-for': `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}` };
}

test.describe('the authentication endpoints of the running server', () => {
	test('answer nothing about sessions, the profile or passkeys: the browser does not call those paths', async ({
		request
	}) => {
		for (const path of [
			'/api/auth/get-session',
			'/api/auth/list-sessions',
			'/api/auth/passkey/list-user-passkeys'
		]) {
			expect((await request.get(path)).status(), path).toBe(404);
		}
		for (const path of [
			'/api/auth/revoke-session',
			'/api/auth/revoke-other-sessions',
			'/api/auth/update-user',
			'/api/auth/sign-out'
		]) {
			const response = await request.post(path, { headers: ownAddress(), data: {} });
			expect(response.status(), path).toBe(404);
		}
	});

	test('do not offer a way to sign up', async ({ request }) => {
		const response = await request.post('/api/auth/sign-up/email', {
			headers: ownAddress(),
			data: {
				email: `${randomUUID()}@example.test`,
				password: 'correct horse battery',
				name: 'Eve'
			}
		});
		expect(response.status()).toBe(404);
	});

	test('answer a request for a code the same way for an address with no account, and send nothing', async ({
		request,
		baseURL
	}) => {
		const address = `${randomUUID()}@example.test`;
		const response = await request.post('/api/auth/email-otp/send-verification-otp', {
			headers: { ...ownAddress(), origin: baseURL ?? '' },
			data: { email: address, type: 'sign-in' }
		});
		expect(response.status()).toBe(200);
		expect(await response.json()).toEqual({ success: true });

		// Give a mail the time it would need, then look in Mailpit.
		await new Promise((resolve) => setTimeout(resolve, 500));
		const mailbox = await request.get(
			`http://localhost:8025/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`
		);
		expect(((await mailbox.json()) as { messages_count: number }).messages_count).toBe(0);
	});

	test('refuse a code request from a page of another site', async ({ request }) => {
		const response = await request.post('/api/auth/email-otp/send-verification-otp', {
			headers: { ...ownAddress(), origin: 'https://evil.example', cookie: 'x=1' },
			data: { email: `${randomUUID()}@example.test`, type: 'sign-in' }
		});
		expect(response.status()).toBe(403);
	});
});
