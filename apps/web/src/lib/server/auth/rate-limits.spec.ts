import { createInvitation } from '@teach/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventFor, registerPasskeyFor } from '../settings/testing.ts';
import { codeAttempts, rateLimits } from './rate-limit.ts';
import {
	call,
	cookieOf,
	createPerson,
	createTestAuth,
	jsonOf,
	uniqueEmail,
	uniqueIp,
	type TestAuth
} from './testing.ts';
import { createVirtualAuthenticator } from './virtual-authenticator.ts';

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

	// What docs/08 says, in one place, with the number of attempts per code.
	it('are the limits of the plan', () => {
		expect(rateLimits.codeRequestPerAddress).toEqual({ window: 15 * 60, max: 3 });
		expect(rateLimits.codeRequestPerIp).toEqual({ window: 60 * 60, max: 10 });
		expect(rateLimits.invitationOpenPerIp).toEqual({ window: 60 * 60, max: 10 });
		expect(codeAttempts).toBe(5);
		// The same thirty a quarter of an hour for a passkey as for a code, and twice that of
		// challenges, since a visit of the sign-in page asks for two.
		expect(rateLimits.codeVerificationPerIp).toEqual({ window: 15 * 60, max: 30 });
		expect(rateLimits.passkeyVerificationPerIp).toEqual({ window: 15 * 60, max: 30 });
		expect(rateLimits.passkeyOptionsPerIp).toEqual({ window: 15 * 60, max: 60 });
	});

	/** The keys that this instance holds in Redis. */
	const keysOf = async () => new Set(await t.redis.keys(`${t.keyPrefix}*`));
	const nameOf = (key: string) => key.slice(t.keyPrefix.length);
	/** The counters of limits among the keys that were not there before. */
	const isCounter = (name: string) =>
		name.includes('|/') || /^(code-address|invitation-open|step-up-tries):/.test(name);
	const countersSince = async (before: Set<string>) =>
		[...(await keysOf())].filter((key) => !before.has(key) && isCounter(nameOf(key)));

	describe('the counters in Redis', () => {
		it('each live as long as their window, and no longer', async () => {
			const person = await createPerson(t);
			const cases = [
				{
					what: 'a request for a code',
					run: () => requestCode(uniqueEmail(), uniqueIp()),
					expected: [
						{ name: /^code-address:[0-9a-f]{64}$/, window: 900 },
						{ name: /^ip:[0-9a-f]{64}\|\/email-otp\/send-verification-otp$/, window: 3600 }
					]
				},
				{
					what: 'a try to sign in with a code',
					run: () =>
						call(t, '/sign-in/email-otp', {
							body: { email: uniqueEmail(), otp: '000000' },
							ip: uniqueIp()
						}),
					expected: [{ name: /^ip:[0-9a-f]{64}\|\/sign-in\/email-otp$/, window: 900 }]
				},
				{
					what: 'a try to sign in with a passkey',
					run: async () => {
						await call(t, '/passkey/generate-authenticate-options', { ip: uniqueIp() });
					},
					expected: [
						{ name: /^ip:[0-9a-f]{64}\|\/passkey\/generate-authenticate-options$/, window: 900 }
					]
				},
				{
					what: 'a visit to an invitation link',
					run: () => t.openInvitation('x', uniqueIp(), new Date()),
					expected: [{ name: /^invitation-open:[0-9a-f]{64}$/, window: 3600 }]
				},
				{
					what: 'a try to confirm a sensitive action',
					run: async () => t.stepUp.passkeyOptions(await eventFor(t, { person })),
					expected: [{ name: /^step-up-tries:[0-9a-f]{64}$/, window: 900 }]
				}
			];
			for (const { what, run, expected } of cases) {
				const before = await keysOf();
				await run();
				const added = (await countersSince(before)).map(nameOf);
				expect(added.length, what).toBe(expected.length);
				for (const { name, window } of expected) {
					const found = added.filter((candidate) => name.test(candidate));
					expect(found, `${what}: ${name}`).toHaveLength(1);
					const ttl = await t.redis.ttl(`${t.keyPrefix}${found[0]}`);
					expect(ttl, what).toBeGreaterThan(0);
					expect(ttl, what).toBeLessThanOrEqual(window);
				}
			}
		});
	});

	describe('the addresses in the counters', () => {
		/** What every exposed path of Better Auth does with an address, as a client would call it. */
		async function useAllPaths(ip: string, email: string) {
			await call(t, '/email-otp/send-verification-otp', {
				body: { email, type: 'sign-in' },
				ip
			});
			await call(t, '/sign-in/email-otp', { body: { email, otp: '000000' }, ip });
			await call(t, '/passkey/generate-authenticate-options', { ip });
			await call(t, '/passkey/generate-register-options', { ip });
			await call(t, '/passkey/verify-authentication', { body: { response: {} }, ip });
			await call(t, '/passkey/verify-registration', { body: { response: {} }, ip });
		}
		const paths = [
			'/email-otp/send-verification-otp',
			'/sign-in/email-otp',
			'/passkey/generate-authenticate-options',
			'/passkey/generate-register-options',
			'/passkey/verify-authentication',
			'/passkey/verify-registration'
		];
		const names = async () => [...(await keysOf())].map(nameOf);

		it('are the keyed hash that the audit log carries, and never the address', async () => {
			const v4 = uniqueIp();
			const v6 = '2001:db8:aa:bb::7';
			const email = uniqueEmail('hidden');
			await useAllPaths(v4, email);
			await useAllPaths(v6, email);

			const keys = await names();
			for (const key of keys) {
				// Not the address as the client has it, nor as Better Auth writes it, nor the address of mail.
				for (const forbidden of [v4, v6, '2001:0db8:00aa:00bb', email, email.split('@')[0] ?? '']) {
					expect(key, forbidden).not.toContain(forbidden);
				}
			}
			// The hash is the one of the entries of the audit log, for the address as Better Auth
			// reads it: an IPv4 address as it is, an IPv6 address as its /64 network.
			for (const [ip, hash] of [
				[v4, t.auditor.hashAddress(v4)],
				[v6, t.auditor.hashAddress(v6)]
			] as const) {
				expect(hash, ip).toMatch(/^[0-9a-f]{64}$/);
				for (const path of paths) expect(keys, `${ip} ${path}`).toContain(`ip:${hash}|${path}`);
			}
		});

		it('are one counter for the addresses of a /64 network, and another for each other network', async () => {
			const before = new Set(await names());
			const sameNetwork = [
				'2001:db8:cc:dd::1',
				'2001:db8:cc:dd:0:0:0:ff',
				'2001:db8:cc:dd:ffff::2'
			];
			for (const ip of sameNetwork) {
				await call(t, '/passkey/generate-authenticate-options', { ip });
			}
			const added = (await names()).filter(
				(name) => !before.has(name) && name.includes('|/passkey')
			);
			expect(added).toEqual([
				`ip:${t.auditor.hashAddress('2001:db8:cc:dd::1')}|/passkey/generate-authenticate-options`
			]);
			expect(t.auditor.hashAddress('2001:db8:cc:ee::1')).not.toBe(
				t.auditor.hashAddress('2001:db8:cc:dd::1')
			);
		});
	});

	describe('signing in with a passkey', () => {
		/** An answer that is checked and refused at once, and that costs the refused sign-in no time. */
		const attempt = (ip: string) =>
			call(t, '/passkey/verify-authentication', { body: { response: {} }, ip });
		const challenge = (ip: string) => call(t, '/passkey/generate-authenticate-options', { ip });

		it('allows thirty tries from an IP address in a quarter of an hour, and refuses the thirty-first', async () => {
			const ip = uniqueIp();
			const statuses: number[] = [];
			for (let request = 0; request < 31; request++) statuses.push((await attempt(ip)).status);
			// Refused for the missing challenge, as any try with nothing to answer is, and then for the limit.
			expect(statuses.slice(0, 30).every((status) => status === 400)).toBe(true);
			expect(statuses[30]).toBe(429);
			// Another client is not held back.
			expect((await attempt(uniqueIp())).status).toBe(400);
		});

		it('allows sixty challenges, and refuses the sixty-first, and says how long to wait', async () => {
			const ip = uniqueIp();
			const statuses: number[] = [];
			let refused: Response | undefined;
			for (let request = 0; request < 61; request++) {
				const response = await challenge(ip);
				statuses.push(response.status);
				if (response.status === 429) refused = response;
			}
			expect(statuses.slice(0, 60).every((status) => status === 200)).toBe(true);
			expect(statuses[60]).toBe(429);
			const wait = Number(refused?.headers.get('x-retry-after'));
			expect(wait).toBeGreaterThan(0);
			expect(wait).toBeLessThanOrEqual(900);
			expect((await challenge(uniqueIp())).status).toBe(200);
		});

		it('counts the addresses of one IPv6 network as one client', async () => {
			const group = () => Math.floor(Math.random() * 0xffff).toString(16);
			const [third, fourth] = [group(), group()];
			const statuses: number[] = [];
			for (let request = 1; request <= 31; request++) {
				statuses.push(
					(await attempt(`2001:db8:${third}:${fourth}::${request.toString(16)}`)).status
				);
			}
			expect(statuses[30]).toBe(429);
		});

		it('never stops a person who signs in over and over, with the autofill and the button', async () => {
			const person = await createPerson(t);
			const authenticator = createVirtualAuthenticator(t.origin);
			await registerPasskeyFor(t, person, authenticator, 'Laptop');
			const ip = uniqueIp();
			// Ten visits of the sign-in page in a quarter of an hour: two challenges and one answer each.
			for (let visit = 0; visit < 10; visit++) {
				await challenge(ip);
				const options = await challenge(ip);
				const response = await call(t, '/passkey/verify-authentication', {
					cookie: cookieOf(options),
					body: { response: authenticator.authenticate((await jsonOf(options)) as never) },
					ip
				});
				expect(response.status, `visit ${visit}`).toBe(200);
			}
		});
	});

	describe('when a window has run out', () => {
		/** Ends the windows of the counters that were made since `before`, as time passing does. */
		async function runOut(before: Set<string>) {
			for (const key of await countersSince(before)) await t.redis.pexpire(key, 1);
			await new Promise((resolve) => setTimeout(resolve, 20));
		}

		it('lets a fourth request for a code through, per address', async () => {
			const email = uniqueEmail();
			const before = await keysOf();
			for (let request = 0; request < 3; request++)
				expect((await requestCode(email)).status).toBe(200);
			expect((await requestCode(email)).status).toBe(429);
			await runOut(before);
			expect((await requestCode(email)).status).toBe(200);
		});

		it('lets an eleventh request for a code through, per IP address', async () => {
			const ip = uniqueIp();
			const before = await keysOf();
			for (let request = 0; request < 10; request++) {
				expect((await requestCode(uniqueEmail(), ip)).status).toBe(200);
			}
			expect((await requestCode(uniqueEmail(), ip)).status).toBe(429);
			await runOut(before);
			expect((await requestCode(uniqueEmail(), ip)).status).toBe(200);
		});

		it('lets a try to sign in with a code through again, per IP address', async () => {
			const ip = uniqueIp();
			const before = await keysOf();
			const attempt = async () =>
				(await call(t, '/sign-in/email-otp', { body: { email: uniqueEmail(), otp: '000000' }, ip }))
					.status;
			for (let request = 0; request < rateLimits.codeVerificationPerIp.max; request++) {
				expect(await attempt()).toBe(400);
			}
			expect(await attempt()).toBe(429);
			await runOut(before);
			expect(await attempt()).toBe(400);
		});

		it('lets a try to sign in with a passkey through again, per IP address', async () => {
			const ip = uniqueIp();
			const before = await keysOf();
			const attempt = async () =>
				(await call(t, '/passkey/verify-authentication', { body: { response: {} }, ip })).status;
			for (let request = 0; request < rateLimits.passkeyVerificationPerIp.max; request++) {
				expect(await attempt()).toBe(400);
			}
			expect(await attempt()).toBe(429);
			await runOut(before);
			expect(await attempt()).toBe(400);
		});

		it('lets an eleventh visit to an invitation link through', async () => {
			const ip = uniqueIp();
			const before = await keysOf();
			for (let visit = 0; visit < 10; visit++) {
				expect((await t.openInvitation('x', ip, new Date())).outcome).toBe('unknown');
			}
			expect((await t.openInvitation('x', ip, new Date())).outcome).toBe('rate-limited');
			await runOut(before);
			expect((await t.openInvitation('x', ip, new Date())).outcome).toBe('unknown');
		});

		it('lets a try to confirm a sensitive action through again, per person', async () => {
			const person = await createPerson(t);
			const before = await keysOf();
			const reason = async () => {
				const result = await t.stepUp.passkeyOptions(await eventFor(t, { person }));
				return result.ok ? 'ok' : result.reason;
			};
			for (let request = 0; request < rateLimits.stepUpPerPerson.max; request++) {
				expect(await reason()).toBe('no_passkey');
			}
			expect(await reason()).toBe('rate_limited');
			await runOut(before);
			expect(await reason()).toBe('no_passkey');
		});
	});

	describe('for an IPv6 network', () => {
		/** An address in a network of its own: every address of the /64 has the same first four groups. */
		const network = () => {
			const group = () => Math.floor(Math.random() * 0xffff).toString(16);
			const [third, fourth] = [group(), group()];
			return (host: number) => `2001:db8:${third}:${fourth}::${host.toString(16)}`;
		};

		it('counts the addresses of one /64 network as one client, for requests for a code', async () => {
			const own = network();
			const statuses: number[] = [];
			let refused: Response | undefined;
			for (let request = 1; request <= 11; request++) {
				const response = await requestCode(uniqueEmail(), own(request));
				statuses.push(response.status);
				if (response.status === 429) refused = response;
			}
			expect(statuses.slice(0, 10)).toEqual(Array(10).fill(200));
			expect(statuses[10]).toBe(429);
			// It says how long to wait: at most the hour of the window.
			const wait = Number(refused?.headers.get('x-retry-after'));
			expect(wait).toBeGreaterThan(0);
			expect(wait).toBeLessThanOrEqual(3600);
			// Another network is not affected.
			expect((await requestCode(uniqueEmail(), network()(1))).status).toBe(200);
		});

		it('counts them as one for tries to sign in with a code', async () => {
			const own = network();
			const statuses: number[] = [];
			for (let request = 1; request <= rateLimits.codeVerificationPerIp.max + 1; request++) {
				statuses.push(
					(
						await call(t, '/sign-in/email-otp', {
							body: { email: uniqueEmail(), otp: '000000' },
							ip: own(request)
						})
					).status
				);
			}
			expect(statuses.at(-1)).toBe(429);
		});

		it('counts them as one for opening an invitation link, and keeps another network apart', async () => {
			const own = network();
			const { token } = await createInvitation(
				t.database.db,
				{ email: uniqueEmail(), role: 'member' },
				{ id: null },
				new Date()
			);
			const outcomes: string[] = [];
			for (let visit = 1; visit <= 11; visit++) {
				outcomes.push((await t.openInvitation(token, own(visit), new Date())).outcome);
			}
			expect(outcomes.slice(0, 10)).toEqual(Array(10).fill('found'));
			expect(outcomes[10]).toBe('rate-limited');
			expect((await t.openInvitation(token, network()(1), new Date())).outcome).toBe('found');
		});
	});

	it('answers a limited request with a JSON body', async () => {
		const email = uniqueEmail();
		for (let i = 0; i < 3; i++) await requestCode(email);
		const refused = await requestCode(email);
		expect(String((await jsonOf(refused)).message)).toContain('Too many');
	});
});
