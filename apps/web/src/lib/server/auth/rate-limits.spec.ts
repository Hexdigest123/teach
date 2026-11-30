import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rateLimits } from './rate-limit.ts';
import {
	call,
	createPerson,
	createTestAuth,
	jsonOf,
	uniqueEmail,
	uniqueIp,
	type TestAuth
} from './testing.ts';

describe('rate limits', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	const requestCode = (email: string, ip = uniqueIp(), headers?: Record<string, string>) =>
		call(t, '/email-otp/send-verification-otp', { body: { email, type: 'sign-in' }, ip, headers });

	describe('asking for a code', () => {
		it('allows three per address in fifteen minutes, from any addresses, and refuses the fourth', async () => {
			expect(rateLimits.codeRequestPerAddress).toEqual({ window: 900, max: 3 });
			const person = await createPerson(t);
			const statuses: number[] = [];
			for (let i = 0; i < 4; i++) statuses.push((await requestCode(person.email)).status);
			expect(statuses).toEqual([200, 200, 200, 429]);
			// The first three were mailed; the refused one was not.
			await t.mailer.waitFor(3);
			await new Promise((resolve) => setTimeout(resolve, 100));
			expect(t.mailer.sent.filter((m) => m.to === person.email)).toHaveLength(3);
		});

		it('says how long to wait', async () => {
			const email = uniqueEmail();
			for (let i = 0; i < 3; i++) await requestCode(email);
			const refused = await requestCode(email);
			expect(refused.status).toBe(429);
			expect(refused.headers.get('x-retry-after')).toBe('900');
		});

		it('counts addresses that have no account in the same way, so the answer reveals nothing', async () => {
			const email = uniqueEmail('unknown');
			const statuses: number[] = [];
			for (let i = 0; i < 4; i++) statuses.push((await requestCode(email)).status);
			expect(statuses).toEqual([200, 200, 200, 429]);
		});

		it('counts one address however it is written', async () => {
			const email = uniqueEmail('mixed');
			const statuses: number[] = [];
			for (const form of [email, email.toUpperCase(), ` ${email} `, email]) {
				statuses.push((await requestCode(form)).status);
			}
			expect(statuses[3]).toBe(429);
		});

		it('does not limit one address because of another', async () => {
			const busy = uniqueEmail();
			for (let i = 0; i < 4; i++) await requestCode(busy);
			expect((await requestCode(uniqueEmail())).status).toBe(200);
		});

		it('allows ten per IP address in an hour, whatever the addresses, and refuses the eleventh', async () => {
			expect(rateLimits.codeRequestPerIp).toEqual({ window: 3600, max: 10 });
			const ip = uniqueIp();
			const statuses: number[] = [];
			for (let i = 0; i < 11; i++) statuses.push((await requestCode(uniqueEmail(), ip)).status);
			expect(statuses.slice(0, 10)).toEqual(Array(10).fill(200));
			expect(statuses[10]).toBe(429);
			// Another client is not affected.
			expect((await requestCode(uniqueEmail(), uniqueIp())).status).toBe(200);
		});

		it('trusts the address the server saw, not the ones the client claims', async () => {
			const ip = uniqueIp();
			const statuses: number[] = [];
			for (let i = 0; i < 11; i++) {
				const claimed = uniqueIp();
				statuses.push(
					(
						await requestCode(uniqueEmail(), ip, {
							'x-forwarded-for': claimed,
							'x-real-ip': claimed,
							'cf-connecting-ip': claimed,
							'x-teach-client-ip': claimed
						})
					).status
				);
			}
			expect(statuses[10]).toBe(429);
		});

		it('keeps its counters in Redis under the prefix, with a lifetime', async () => {
			const pattern = `${t.keyPrefix}code-address:*`;
			const before = new Set(await t.redis.keys(pattern));
			const email = uniqueEmail();
			await requestCode(email);
			const added = (await t.redis.keys(pattern)).filter((key) => !before.has(key));

			expect(added).toHaveLength(1);
			// Not the address itself.
			expect(added[0]).not.toContain(email);
			const ttl = await t.redis.ttl(added[0] ?? '');
			expect(ttl).toBeGreaterThan(0);
			expect(ttl).toBeLessThanOrEqual(900);
		});
	});

	describe('signing in with a code', () => {
		it('stops a client that keeps trying, far above what a person needs', async () => {
			expect(rateLimits.codeVerificationPerIp.max).toBe(30);
			const ip = uniqueIp();
			const statuses: number[] = [];
			for (let i = 0; i < 31; i++) {
				const response = await call(t, '/sign-in/email-otp', {
					body: { email: uniqueEmail(), otp: '000000' },
					ip
				});
				statuses.push(response.status);
			}
			expect(statuses.slice(0, 30).every((status) => status === 400)).toBe(true);
			expect(statuses[30]).toBe(429);
		});
	});

	describe('opening an invitation link', () => {
		it('allows ten per IP address in an hour and refuses the eleventh, for good tokens and bad', async () => {
			expect(rateLimits.invitationOpenPerIp).toEqual({ window: 3600, max: 10 });
			const ip = uniqueIp();
			const now = new Date();
			const outcomes: string[] = [];
			for (let i = 0; i < 11; i++) {
				outcomes.push((await t.openInvitation(`not-a-token-${i}`, ip, now)).outcome);
			}
			expect(outcomes.slice(0, 10)).toEqual(Array(10).fill('unknown'));
			expect(outcomes[10]).toBe('rate-limited');
			expect((await t.openInvitation('another', uniqueIp(), now)).outcome).toBe('unknown');
		});

		it('finds an invitation by its token, with its status', async () => {
			const { createInvitation } = await import('@teach/db');
			const { invitation, token } = await createInvitation(
				t.database.db,
				{ email: uniqueEmail(), role: 'member' },
				{ id: null },
				new Date()
			);
			const found = await t.openInvitation(token, uniqueIp(), new Date());
			expect(found).toEqual({ outcome: 'found', invitation });
		});

		it('keeps a client whose address is unknown in one bucket', async () => {
			const now = new Date();
			const outcomes: string[] = [];
			for (let i = 0; i < 11; i++) outcomes.push((await t.openInvitation('x', null, now)).outcome);
			expect(outcomes[10]).toBe('rate-limited');
		});
	});

	it('answers a limited request with a JSON body', async () => {
		const email = uniqueEmail();
		for (let i = 0; i < 3; i++) await requestCode(email);
		const refused = await requestCode(email);
		expect(String((await jsonOf(refused)).message)).toContain('Too many');
	});
});
