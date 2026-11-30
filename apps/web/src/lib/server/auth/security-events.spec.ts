import { createInvitation } from '@teach/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { eventFor, registerPasskeyFor } from '../settings/testing.ts';
import { rateLimits } from './rate-limit.ts';
import {
	call,
	cookieOf,
	createPerson,
	createTestAuth,
	jsonOf,
	requestCode,
	uniqueEmail,
	uniqueIp,
	type TestAuth,
	type TestPerson
} from './testing.ts';
import { createVirtualAuthenticator, type VirtualAuthenticator } from './virtual-authenticator.ts';

interface Row {
	actor_id: string | null;
	action: string;
	entity_type: string | null;
	entity_id: string | null;
	detail: Record<string, unknown>;
	ip_hash: string | null;
}

describe('what the audit log hears of failed sign-ins and refused requests', () => {
	let t: TestAuth;
	/** Everything that must never be found in an entry or in a key of Redis that dedupes one. */
	const secrets = new Set<string>();

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	const rows = async (action: string, where = ''): Promise<Row[]> =>
		(
			await t.database.pool.query<Row>(
				`select actor_id, action, entity_type, entity_id, detail, ip_hash from audit_log where action = $1 ${where} order by id`,
				[action]
			)
		).rows;
	const hashOf = (ip: string) => t.auditor.hashAddress(ip) ?? '';
	const forAddress = (action: string, ip: string) => rows(action, `and ip_hash = '${hashOf(ip)}'`);

	/** Remembers what an entry must not hold: an address, its first part, an IP address. */
	function keepSecret(...values: string[]) {
		for (const value of values) {
			secrets.add(value);
			if (value.includes('@')) secrets.add(value.split('@')[0] ?? value);
		}
	}

	const signIn = (email: string, otp: string, ip = uniqueIp()) =>
		call(t, '/sign-in/email-otp', { body: { email, otp }, ip });
	const askForCode = (email: string, ip = uniqueIp()) =>
		call(t, '/email-otp/send-verification-otp', { body: { email, type: 'sign-in' }, ip });

	/** Ends the windows of what was made since `before`: the counters, and the memory of an entry. */
	async function runOut(before: Set<string>) {
		const after = await t.redis.keys(`${t.keyPrefix}*`);
		for (const key of after) {
			const name = key.slice(t.keyPrefix.length);
			const counter =
				name.includes('|/') || /^(code-address|invitation-open|step-up-tries):/.test(name);
			if (!before.has(key) && (counter || name.startsWith('audit-once:'))) {
				await t.redis.pexpire(key, 1);
			}
		}
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
	const keysNow = async () => new Set(await t.redis.keys(`${t.keyPrefix}*`));

	describe('a code that is used up', () => {
		it('is written down once, about the person whose code it was, and the wrong codes before it are not', async () => {
			const person = await createPerson(t);
			const code = await requestCode(t, person.email);
			const wrong = code === '000000' ? '000001' : '000000';
			const ips = Array.from({ length: 8 }, () => uniqueIp());
			keepSecret(person.email, code, wrong, ...ips);
			const before = (await rows('auth.lockout')).length;

			for (let attempt = 0; attempt < 5; attempt++) await signIn(person.email, wrong, ips[attempt]);
			// Five wrong codes are five refusals and no entry.
			expect((await rows('auth.lockout')).length).toBe(before);
			expect(await rows('auth.sign_in.failed', `and ip_hash = '${hashOf(ips[0] ?? '')}'`)).toEqual(
				[]
			);

			// The sixth is refused, with the right code, because the attempts are used up.
			expect((await signIn(person.email, code, ips[5])).status).toBe(400);
			for (const ip of ips.slice(6)) await signIn(person.email, code, ip);

			const written = (await rows('auth.lockout')).slice(before);
			expect(written).toHaveLength(1);
			expect(written[0]).toEqual({
				actor_id: null,
				action: 'auth.lockout',
				entity_type: 'user',
				entity_id: person.id,
				detail: { method: 'code', via: 'sign_in', schema_version: 1 },
				ip_hash: hashOf(ips[5] ?? '')
			});
		});

		it('is written down once for the time a code is valid, and again when that has passed', async () => {
			const person = await createPerson(t);
			keepSecret(person.email);
			const exhaust = async () => {
				const code = await requestCode(t, person.email);
				keepSecret(code);
				const wrong = code === '000000' ? '000001' : '000000';
				for (let attempt = 0; attempt < 5; attempt++) await signIn(person.email, wrong);
				await signIn(person.email, code);
			};
			const own = async () => (await rows('auth.lockout', `and entity_id = '${person.id}'`)).length;
			const before = await keysNow();

			await exhaust();
			expect(await own()).toBe(1);
			// Another code, used up as well, in the same time.
			await exhaust();
			expect(await own()).toBe(1);
			// Later.
			await runOut(before);
			await exhaust();
			expect(await own()).toBe(2);
		});

		it('is written down for the confirmation of a sensitive action too, by the person it is about', async () => {
			const person = await createPerson(t);
			keepSecret(person.email);
			const event = await eventFor(t, { person });
			const code = await requestCode(t, person.email);
			keepSecret(code);
			const wrong = code === '000000' ? '000001' : '000000';
			for (let attempt = 0; attempt < 5; attempt++) await t.stepUp.confirmWithCode(event, wrong);
			expect(await rows('auth.lockout', `and entity_id = '${person.id}'`)).toEqual([]);

			expect(await t.stepUp.confirmWithCode(event, code)).toMatchObject({
				reason: 'too_many_attempts'
			});
			await t.stepUp.confirmWithCode(event, code);
			const written = await rows('auth.lockout', `and entity_id = '${person.id}'`);
			expect(written).toHaveLength(1);
			expect(written[0]).toMatchObject({
				actor_id: person.id,
				entity_type: 'user',
				detail: { method: 'code', via: 'step_up' }
			});
		});
	});

	describe('a limit that refuses a request', () => {
		it('is written down once for a counter and its window, for the code request of an address', async () => {
			const email = uniqueEmail();
			const ip = uniqueIp();
			keepSecret(email, ip);
			const before = (await rows('auth.rate_limited')).length;
			const statuses: number[] = [];
			for (let request = 0; request < 8; request++) {
				statuses.push((await askForCode(email, request === 7 ? ip : uniqueIp())).status);
			}
			expect(statuses).toEqual([200, 200, 200, 429, 429, 429, 429, 429]);
			const written = (await rows('auth.rate_limited')).slice(before);
			expect(written).toHaveLength(1);
			expect(written[0]).toMatchObject({
				actor_id: null,
				detail: { limiter: 'code_request_address', window_seconds: 900, max: 3 }
			});
			expect(written[0]?.entity_id).toBeNull();
		});

		it('is written down once for the code requests of an IP address, with the keyed hash of it', async () => {
			const ip = uniqueIp();
			keepSecret(ip);
			for (let request = 0; request < 14; request++) {
				const email = uniqueEmail();
				keepSecret(email);
				await askForCode(email, ip);
			}
			const written = await forAddress('auth.rate_limited', ip);
			expect(written).toHaveLength(1);
			expect(written[0]).toMatchObject({
				detail: { limiter: 'code_request_ip', window_seconds: 3600, max: 10 }
			});
		});

		it('is written down once for the tries to sign in with a code from an IP address', async () => {
			const ip = uniqueIp();
			keepSecret(ip);
			for (let attempt = 0; attempt < rateLimits.codeVerificationPerIp.max + 3; attempt++) {
				await signIn(uniqueEmail(), '000000', ip);
			}
			const written = await forAddress('auth.rate_limited', ip);
			expect(written).toHaveLength(1);
			expect(written[0]).toMatchObject({
				detail: { limiter: 'sign_in_ip', window_seconds: 900, max: 30 }
			});
		});

		it('is written down once for the tries and the challenges of a passkey sign-in from an IP address', async () => {
			const tries = uniqueIp();
			const challenges = uniqueIp();
			keepSecret(tries, challenges);
			for (let request = 0; request < rateLimits.passkeyVerificationPerIp.max + 3; request++) {
				await call(t, '/passkey/verify-authentication', { body: { response: {} }, ip: tries });
			}
			for (let request = 0; request < rateLimits.passkeyOptionsPerIp.max + 3; request++) {
				await call(t, '/passkey/generate-authenticate-options', { ip: challenges });
			}
			const ofTries = await forAddress('auth.rate_limited', tries);
			expect(ofTries).toHaveLength(1);
			expect(ofTries[0]).toMatchObject({
				detail: { limiter: 'passkey_sign_in_ip', window_seconds: 900, max: 30 }
			});
			const ofChallenges = await forAddress('auth.rate_limited', challenges);
			expect(ofChallenges).toHaveLength(1);
			expect(ofChallenges[0]).toMatchObject({
				detail: { limiter: 'passkey_options_ip', window_seconds: 900, max: 60 }
			});
		});

		it('is written down once for the visits to an invitation link from an IP address', async () => {
			const ip = uniqueIp();
			keepSecret(ip);
			const { token } = await createInvitation(
				t.database.db,
				{ email: uniqueEmail(), role: 'member' },
				{ id: null },
				new Date()
			);
			keepSecret(token);
			for (let visit = 0; visit < 14; visit++) await t.openInvitation(token, ip, new Date());
			const written = await forAddress('auth.rate_limited', ip);
			expect(written).toHaveLength(1);
			expect(written[0]).toMatchObject({
				detail: { limiter: 'invitation_link', window_seconds: 3600, max: 10 }
			});
		});

		it('is written down once for the tries of a person to confirm a sensitive action, by that person', async () => {
			const person = await createPerson(t);
			keepSecret(person.email);
			const event = await eventFor(t, { person });
			for (let attempt = 0; attempt < rateLimits.stepUpPerPerson.max + 3; attempt++) {
				await t.stepUp.passkeyOptions(event);
			}
			const written = await rows('auth.rate_limited', `and actor_id = '${person.id}'`);
			expect(written).toHaveLength(1);
			expect(written[0]).toMatchObject({
				detail: { limiter: 'step_up', window_seconds: 900, max: 30 }
			});
		});

		it('is written down once when many requests are refused at the same moment', async () => {
			const email = uniqueEmail();
			keepSecret(email);
			for (let request = 0; request < 3; request++) await askForCode(email);
			const before = (await rows('auth.rate_limited')).length;
			const refused = await Promise.all(Array.from({ length: 8 }, () => askForCode(email)));
			expect(refused.map((response) => response.status)).toEqual(Array(8).fill(429));
			expect((await rows('auth.rate_limited')).length).toBe(before + 1);
		});

		it('is written down again in the next window', async () => {
			const email = uniqueEmail();
			keepSecret(email);
			const opened = await keysNow();
			const own = async () =>
				(await rows('auth.rate_limited')).filter(
					(row) => (row.detail as { limiter?: string }).limiter === 'code_request_address'
				).length;
			const before = await own();
			for (let request = 0; request < 5; request++) await askForCode(email);
			expect(await own()).toBe(before + 1);
			await runOut(opened);
			for (let request = 0; request < 5; request++) await askForCode(email);
			expect(await own()).toBe(before + 2);
		});
	});

	describe('a passkey that fails to sign anyone in', () => {
		let first: TestPerson;
		let key: VirtualAuthenticator;

		beforeAll(async () => {
			first = await createPerson(t);
			key = createVirtualAuthenticator(t.origin);
			await registerPasskeyFor(t, first, key, 'Laptop');
			keepSecret(first.email, key.credentialId);
		});

		const garbled = (answer: unknown) => ({
			...(answer as object),
			response: {
				...(answer as { response: object }).response,
				signature: Buffer.alloc(70, 7).toString('base64url')
			}
		});
		async function fail(authenticator: VirtualAuthenticator, ip: string) {
			const options = await call(t, '/passkey/generate-authenticate-options', { ip });
			return call(t, '/passkey/verify-authentication', {
				cookie: cookieOf(options),
				body: { response: garbled(authenticator.authenticate((await jsonOf(options)) as never)) },
				ip
			});
		}

		it('is written down once for a network and a window, whether the passkey is known or not', async () => {
			const ghost = createVirtualAuthenticator(t.origin);
			keepSecret(ghost.credentialId);
			const ip = uniqueIp();
			const other = uniqueIp();
			keepSecret(ip, other);

			for (const authenticator of [key, ghost, key, ghost]) {
				expect((await fail(authenticator, ip)).status).toBe(401);
			}
			const written = await forAddress('auth.sign_in.failed', ip);
			expect(written).toHaveLength(1);
			expect(written[0]).toEqual({
				actor_id: null,
				action: 'auth.sign_in.failed',
				entity_type: null,
				entity_id: null,
				detail: { method: 'passkey', schema_version: 1 },
				ip_hash: hashOf(ip)
			});

			// Another network has its own.
			await fail(ghost, other);
			expect(await forAddress('auth.sign_in.failed', other)).toHaveLength(1);
		});

		it('is not written down when the passkey signs in', async () => {
			const ip = uniqueIp();
			keepSecret(ip);
			const options = await call(t, '/passkey/generate-authenticate-options', { ip });
			const response = await call(t, '/passkey/verify-authentication', {
				cookie: cookieOf(options),
				body: { response: key.authenticate((await jsonOf(options)) as never) },
				ip
			});
			expect(response.status).toBe(200);
			expect(await forAddress('auth.sign_in.failed', ip)).toEqual([]);
		});
	});

	describe('when writing an entry goes wrong', () => {
		it('does not fail the request, logs nothing about whom it was, and writes the next one', async () => {
			const email = uniqueEmail();
			keepSecret(email);
			for (let request = 0; request < 3; request++) await askForCode(email);
			const logged: string[] = [];
			const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => {
				logged.push(String(line));
			});
			const record = vi.spyOn(t.auditor, 'record').mockRejectedValueOnce(new Error(`for ${email}`));
			try {
				const before = (await rows('auth.rate_limited')).length;
				expect((await askForCode(email)).status).toBe(429);
				expect((await rows('auth.rate_limited')).length).toBe(before);
				expect(logged).toHaveLength(1);
				expect(JSON.parse(logged[0] ?? '')).toEqual({
					level: 'error',
					event: 'security_event_failed',
					action: 'auth.rate_limited',
					reason: 'Error'
				});
				// Not written, so not remembered: the next refusal writes it.
				expect((await askForCode(email)).status).toBe(429);
				expect((await rows('auth.rate_limited')).length).toBe(before + 1);
			} finally {
				record.mockRestore();
				spy.mockRestore();
			}
		});
	});

	describe('whatever the entries and their memory hold', () => {
		it('has no address, no code, no IP address, no token and no id of a passkey', async () => {
			expect(secrets.size).toBeGreaterThan(20);
			const all = await t.database.pool.query<Row>(
				"select actor_id, action, entity_type, entity_id, detail, ip_hash from audit_log where action in ('auth.lockout', 'auth.rate_limited', 'auth.sign_in.failed')"
			);
			expect(all.rows.length).toBeGreaterThan(8);
			const text = JSON.stringify(all.rows);
			for (const secret of secrets) expect(text, secret).not.toContain(secret);

			// The keys of Redis that remember an entry are keyed hashes and names of limits.
			const memory = (await t.redis.keys(`${t.keyPrefix}audit-once:*`)).map((key) =>
				key.slice(t.keyPrefix.length)
			);
			expect(memory.length).toBeGreaterThan(8);
			for (const key of memory) {
				for (const secret of secrets) expect(key, secret).not.toContain(secret);
			}
			// The hash of an address is the one the audit log carries.
			const ips = [...secrets].filter((secret) => /^10\./.test(secret));
			expect(ips.length).toBeGreaterThan(5);
			for (const ip of ips) expect(hashOf(ip)).toMatch(/^[0-9a-f]{64}$/);
		});
	});
});
