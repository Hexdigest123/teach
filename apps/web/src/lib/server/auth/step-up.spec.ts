import { isHttpError } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STEP_UP_MINUTES, STEP_UP_REQUIRED } from '#lib/step-up.ts';
import { eventFor, thrownBy, type TestEvent } from '../settings/testing.ts';
import { createKeyedHasher } from './keyed-hash.ts';
import { rateLimits } from './rate-limit.ts';
import { createStepUp, stepUpResponse, type StepUp } from './step-up.ts';
import {
	call,
	callHandler,
	cookieOf,
	createPerson,
	createTestAuth,
	jsonOf,
	requestCode,
	type TestAuth,
	type TestPerson
} from './testing.ts';
import { createVirtualAuthenticator, type VirtualAuthenticator } from './virtual-authenticator.ts';

const MINUTE = 60 * 1000;

describe('the step-up check', () => {
	let t: TestAuth;
	/** The clock of the check under test, which a test moves by hand. */
	let now: number;
	let stepUp: StepUp;

	beforeAll(async () => {
		t = await createTestAuth();
		stepUp = createStepUp({
			db: t.database.db,
			redis: t.redis,
			keyPrefix: t.keyPrefix,
			origin: t.origin,
			auth: t.auth,
			auditor: t.auditor,
			limiter: t.limiter,
			events: t.securityEvents,
			hashKey: createKeyedHasher(t.secret, 'rate-limit'),
			now: () => now
		});
	});
	afterAll(() => t.cleanup());

	/** A person with a session and, when asked, a passkey of their own. */
	async function personWithPasskey(): Promise<{
		person: TestPerson;
		authenticator: VirtualAuthenticator;
	}> {
		const person = await createPerson(t);
		const authenticator = createVirtualAuthenticator(t.origin);
		const mailed = t.mailer.sent.length;
		const options = await call(t, '/passkey/generate-register-options', { cookie: person.cookie });
		expect(options.status).toBe(200);
		const registered = await call(t, '/passkey/verify-registration', {
			cookie: `${person.cookie}; ${cookieOf(options)}`,
			body: { response: authenticator.register((await jsonOf(options)) as never) }
		});
		expect(registered.status).toBe(200);
		// The mail about the new passkey is sent in the background; later tests count the mail.
		await t.mailer.waitFor(mailed + 1);
		return { person, authenticator };
	}

	/** Asks for a challenge and answers it with the authenticator. */
	async function answer(
		event: TestEvent,
		authenticator: VirtualAuthenticator
	): Promise<{ response: unknown }> {
		const asked = await stepUp.passkeyOptions(event);
		if (!asked.ok) throw new Error(`No challenge: ${asked.reason}`);
		return { response: authenticator.authenticate(asked.options) };
	}

	const auditOf = async (actorId: string, action: string) =>
		(
			await t.database.pool.query<{ detail: Record<string, unknown>; entity_id: string }>(
				'select detail, entity_id from audit_log where actor_id = $1 and action = $2 order by id',
				[actorId, action]
			)
		).rows;

	const counterOf = async (credentialId: string) =>
		(
			await t.database.pool.query<{ counter: number }>(
				'select counter from passkey where credential_id = $1',
				[credentialId]
			)
		).rows[0]?.counter;

	/** The refusal that `require` throws, or undefined when the check passes. */
	async function refusalOf(event: TestEvent): Promise<unknown> {
		return thrownBy(() => stepUp.require(event));
	}

	const asksForStepUp = (thrown: unknown): boolean =>
		isHttpError(thrown) &&
		thrown.status === 403 &&
		(thrown.body as { code?: string }).code === STEP_UP_REQUIRED;

	describe('asking', () => {
		it('refuses a session that has not confirmed itself, with a 403 that has the code', async () => {
			now = Date.now();
			const person = await createPerson(t);
			const thrown = await refusalOf(await eventFor(t, { person }));
			expect(asksForStepUp(thrown)).toBe(true);
			expect((thrown as { body: { message: string } }).body.message).toMatch(/confirm/i);
		});

		it('refuses someone who is not signed in with a 401, not with the request to confirm', async () => {
			const thrown = await refusalOf(await eventFor(t, { person: null }));
			expect(isHttpError(thrown) && thrown.status).toBe(401);
		});
	});

	describe('with a passkey', () => {
		it('offers a challenge that only the passkeys of the person can answer', async () => {
			now = Date.now();
			const { person, authenticator } = await personWithPasskey();
			const other = await personWithPasskey();
			const asked = await stepUp.passkeyOptions(await eventFor(t, { person }));
			if (!asked.ok) throw new Error(asked.reason);
			expect(asked.options.rpId).toBe('localhost');
			expect(asked.options.userVerification).toBe('required');
			expect(asked.options.allowCredentials?.map((credential) => credential.id)).toEqual([
				authenticator.credentialId
			]);
			expect(JSON.stringify(asked.options)).not.toContain(other.authenticator.credentialId);
		});

		it('confirms the session, leaves it as it is, counts the use and writes it down', async () => {
			now = Date.now();
			const { person, authenticator } = await personWithPasskey();
			const event = await eventFor(t, { person });
			const sessionBefore = await jsonOf(
				await callHandler(t, '/get-session', { cookie: person.cookie })
			);
			expect(asksForStepUp(await refusalOf(event))).toBe(true);

			const result = await stepUp.confirmWithPasskey(event, await answer(event, authenticator));
			expect(result).toEqual({ ok: true });
			expect(await refusalOf(await eventFor(t, { person }))).toBeUndefined();

			// No new session, no new cookie: the one session of the person is the one it was.
			const sessions = (await (
				await callHandler(t, '/list-sessions', { cookie: person.cookie })
			).json()) as { id: string }[];
			expect(sessions).toHaveLength(1);
			expect(sessions[0]?.id).toBe((sessionBefore.session as { id: string }).id);
			expect(await counterOf(authenticator.credentialId)).toBe(1);
			const [entry, ...more] = await auditOf(person.id, 'auth.step_up.success');
			expect(more).toEqual([]);
			expect(entry).toMatchObject({ entity_id: person.id });
			expect(entry?.detail).toEqual({ method: 'passkey', schema_version: 1 });
		});

		it('says so when the person has no passkey', async () => {
			const person = await createPerson(t);
			const asked = await stepUp.passkeyOptions(await eventFor(t, { person }));
			expect(asked).toEqual({ ok: false, reason: 'no_passkey' });
		});

		it('refuses the passkey of another person, and says what it says of one that nobody has', async () => {
			now = Date.now();
			const { person } = await personWithPasskey();
			const stranger = await personWithPasskey();
			const nobody = createVirtualAuthenticator(t.origin);

			const event = await eventFor(t, { person });
			const theirs = await stepUp.confirmWithPasskey(
				event,
				await answer(event, stranger.authenticator)
			);
			const unknown = await stepUp.confirmWithPasskey(event, await answer(event, nobody));
			expect(theirs).toEqual({ ok: false, reason: 'passkey_not_accepted' });
			expect(unknown).toEqual(theirs);
			expect(asksForStepUp(await refusalOf(await eventFor(t, { person })))).toBe(true);
			expect(await auditOf(person.id, 'auth.step_up.failure')).toHaveLength(2);
			// The other person's passkey was not used up by it.
			expect(await counterOf(stranger.authenticator.credentialId)).toBe(0);
		});

		it('answers a challenge once', async () => {
			now = Date.now();
			const { person, authenticator } = await personWithPasskey();
			const event = await eventFor(t, { person });
			const body = await answer(event, authenticator);
			expect(await stepUp.confirmWithPasskey(event, body)).toEqual({ ok: true });
			// The same answer again: a replay.
			expect(await stepUp.confirmWithPasskey(event, body)).toEqual({
				ok: false,
				reason: 'challenge_expired'
			});
		});

		it('answers only the latest challenge of the session', async () => {
			now = Date.now();
			const { person, authenticator } = await personWithPasskey();
			const event = await eventFor(t, { person });
			const first = await stepUp.passkeyOptions(event);
			const second = await stepUp.passkeyOptions(event);
			if (!first.ok || !second.ok) throw new Error('no challenge');
			expect(first.options.challenge).not.toBe(second.options.challenge);
			const late = { response: authenticator.authenticate(first.options) };
			expect(await stepUp.confirmWithPasskey(event, late)).toEqual({
				ok: false,
				reason: 'passkey_not_accepted'
			});
			// Used up by the try, so the fresh answer needs a fresh challenge too.
			expect(await refusalOf(await eventFor(t, { person }))).toBeDefined();
		});

		it('refuses an answer that nobody asked for', async () => {
			const { person } = await personWithPasskey();
			const event = await eventFor(t, { person });
			expect(await stepUp.confirmWithPasskey(event, { response: {} })).toEqual({
				ok: false,
				reason: 'challenge_expired'
			});
		});

		it.each([
			['nothing', undefined],
			['text', 'yes'],
			['an empty answer', { response: {} }],
			['an answer without a signature', { response: { id: 'x', response: {} } }]
		])('refuses %s', async (_, body) => {
			const { person, authenticator } = await personWithPasskey();
			const event = await eventFor(t, { person });
			await answer(event, authenticator).then(() => undefined);
			const result = await stepUp.confirmWithPasskey(event, body);
			expect(result).toEqual({ ok: false, reason: 'passkey_not_accepted' });
			expect(asksForStepUp(await refusalOf(await eventFor(t, { person })))).toBe(true);
		});

		it('refuses an answer from another site and one without the check of the person at the device', async () => {
			const { person } = await personWithPasskey();
			const event = await eventFor(t, { person });
			// A passkey of this person, but an authenticator that sees another origin.
			const rows = await t.database.pool.query<{ credential_id: string; public_key: string }>(
				'select credential_id, public_key from passkey where user_id = $1',
				[person.id]
			);
			expect(rows.rows).toHaveLength(1);
			const phisher = createVirtualAuthenticator('https://evil.example');
			expect(await stepUp.confirmWithPasskey(event, await answer(event, phisher))).toEqual({
				ok: false,
				reason: 'passkey_not_accepted'
			});

			const careless = createVirtualAuthenticator(t.origin, { verifiesUser: false });
			expect(await stepUp.confirmWithPasskey(event, await answer(event, careless))).toEqual({
				ok: false,
				reason: 'passkey_not_accepted'
			});
		});
	});

	describe('with a code', () => {
		it('confirms the session with the code that was mailed to the person, and uses the code up', async () => {
			now = Date.now();
			const person = await createPerson(t);
			const code = await requestCode(t, person.email);
			const event = await eventFor(t, { person });
			expect(asksForStepUp(await refusalOf(event))).toBe(true);

			expect(await stepUp.confirmWithCode(event, code)).toEqual({ ok: true });
			expect(await refusalOf(await eventFor(t, { person }))).toBeUndefined();
			const [entry] = await auditOf(person.id, 'auth.step_up.success');
			expect(entry?.detail).toEqual({ method: 'code', schema_version: 1 });
			expect(JSON.stringify(entry)).not.toContain(code);

			// Used up: it neither confirms again nor signs anyone in.
			expect(await stepUp.confirmWithCode(event, code)).toEqual({
				ok: false,
				reason: 'wrong_code'
			});
			const signedIn = await call(t, '/sign-in/email-otp', {
				body: { email: person.email, otp: code }
			});
			expect(signedIn.ok).toBe(false);
			expect(
				(await (
					await callHandler(t, '/list-sessions', { cookie: person.cookie })
				).json()) as unknown[]
			).toHaveLength(1);
		});

		it('refuses a wrong code and writes the failure down, without the code', async () => {
			now = Date.now();
			const person = await createPerson(t);
			const code = await requestCode(t, person.email);
			const wrong = code === '000000' ? '000001' : '000000';
			const event = await eventFor(t, { person });
			expect(await stepUp.confirmWithCode(event, wrong)).toEqual({
				ok: false,
				reason: 'wrong_code'
			});
			expect(asksForStepUp(await refusalOf(await eventFor(t, { person })))).toBe(true);
			const [entry] = await auditOf(person.id, 'auth.step_up.failure');
			expect(entry?.detail).toEqual({ method: 'code', reason: 'wrong_code', schema_version: 1 });
			expect(JSON.stringify(entry)).not.toContain(wrong);
			// The right code still works afterwards: a try that failed uses nothing up.
			expect(await stepUp.confirmWithCode(event, code)).toEqual({ ok: true });
		});

		it('gives a code five tries, as the sign-in does, and then no more', async () => {
			now = Date.now();
			const person = await createPerson(t);
			const code = await requestCode(t, person.email);
			const wrong = code === '000000' ? '000001' : '000000';
			const event = await eventFor(t, { person });
			for (let attempt = 0; attempt < 5; attempt++) {
				expect(await stepUp.confirmWithCode(event, wrong)).toMatchObject({ reason: 'wrong_code' });
			}
			expect(await stepUp.confirmWithCode(event, code)).toEqual({
				ok: false,
				reason: 'too_many_attempts'
			});
			expect(asksForStepUp(await refusalOf(await eventFor(t, { person })))).toBe(true);
		});

		it.each(['', 'abcdef', '12345', '1234567', '12 345', 123456, null, undefined])(
			'refuses %j as something that is not six digits',
			async (code) => {
				const person = await createPerson(t);
				const event = await eventFor(t, { person });
				expect(await stepUp.confirmWithCode(event, code)).toEqual({
					ok: false,
					reason: 'bad_format'
				});
			}
		);

		it("takes the address from the session: the code of another person's address does not confirm", async () => {
			now = Date.now();
			const person = await createPerson(t);
			const other = await createPerson(t);
			const theirCode = await requestCode(t, other.email);
			expect(await stepUp.confirmWithCode(await eventFor(t, { person }), theirCode)).toEqual({
				ok: false,
				reason: 'wrong_code'
			});
			expect(asksForStepUp(await refusalOf(await eventFor(t, { person })))).toBe(true);
			expect(await refusalOf(await eventFor(t, { person: other }))).toBeDefined();
		});

		it('asks for the code through the path of the sign-in, with its limits of three codes in fifteen minutes', async () => {
			const person = await createPerson(t);
			expect(rateLimits.codeRequestPerAddress).toEqual({ window: 900, max: 3 });
			for (let request = 0; request < 3; request++) await requestCode(t, person.email);
			const fourth = await call(t, '/email-otp/send-verification-otp', {
				body: { email: person.email, type: 'sign-in' }
			});
			expect(fourth.status).toBe(429);
		});
	});

	describe('the ten minutes', () => {
		it('hold up to the tenth minute, by the clock of the check', async () => {
			now = Date.parse('2026-06-01T10:00:00Z');
			const { person, authenticator } = await personWithPasskey();
			const event = await eventFor(t, { person });
			expect(await stepUp.confirmWithPasskey(event, await answer(event, authenticator))).toEqual({
				ok: true
			});

			now += 9 * MINUTE + 59_999;
			expect(await refusalOf(await eventFor(t, { person }))).toBeUndefined();
			now += 1;
			expect(STEP_UP_MINUTES).toBe(10);
			expect(asksForStepUp(await refusalOf(await eventFor(t, { person })))).toBe(true);
			// Later it is no better, and the answer is still the request to confirm.
			now += 24 * 60 * MINUTE;
			expect(asksForStepUp(await refusalOf(await eventFor(t, { person })))).toBe(true);
		});

		it('are not extended by a try that fails', async () => {
			now = Date.parse('2026-06-01T10:00:00Z');
			const { person, authenticator } = await personWithPasskey();
			const event = await eventFor(t, { person });
			await stepUp.confirmWithPasskey(event, await answer(event, authenticator));

			now += 9 * MINUTE;
			const code = await requestCode(t, person.email);
			const wrong = code === '000000' ? '000001' : '000000';
			expect(await stepUp.confirmWithCode(event, wrong)).toMatchObject({ ok: false });
			const stranger = createVirtualAuthenticator(t.origin);
			expect(await stepUp.confirmWithPasskey(event, await answer(event, stranger))).toMatchObject({
				ok: false
			});
			expect(await refusalOf(await eventFor(t, { person }))).toBeUndefined();

			now += MINUTE + 1;
			expect(asksForStepUp(await refusalOf(await eventFor(t, { person })))).toBe(true);
		});

		it('start again with a new confirmation, which counts from its own moment', async () => {
			now = Date.parse('2026-06-01T10:00:00Z');
			const { person, authenticator } = await personWithPasskey();
			let event = await eventFor(t, { person });
			await stepUp.confirmWithPasskey(event, await answer(event, authenticator));
			now += 8 * MINUTE;
			event = await eventFor(t, { person });
			expect(await stepUp.confirmWithPasskey(event, await answer(event, authenticator))).toEqual({
				ok: true
			});
			now += 9 * MINUTE;
			expect(await refusalOf(await eventFor(t, { person }))).toBeUndefined();
			now += 2 * MINUTE;
			expect(asksForStepUp(await refusalOf(await eventFor(t, { person })))).toBe(true);
		});

		it('do not hold when the clock of the check runs backwards past the proof', async () => {
			now = Date.parse('2026-06-01T10:00:00Z');
			const { person, authenticator } = await personWithPasskey();
			const event = await eventFor(t, { person });
			await stepUp.confirmWithPasskey(event, await answer(event, authenticator));
			now -= 1;
			expect(asksForStepUp(await refusalOf(await eventFor(t, { person })))).toBe(true);
		});

		it('are kept in Redis under the prefix of Better Auth, with a lifetime of their own', async () => {
			now = Date.now();
			const person = await createPerson(t);
			const code = await requestCode(t, person.email);
			const event = await eventFor(t, { person });
			const before = new Set(await t.redis.keys(`${t.keyPrefix}step-up:*`));
			await stepUp.confirmWithCode(event, code);
			const added = (await t.redis.keys(`${t.keyPrefix}step-up:*`)).filter(
				(key) => !before.has(key)
			);
			expect(added).toHaveLength(1);
			const key = added[0] ?? '';
			const ttl = await t.redis.ttl(key);
			expect(ttl).toBeGreaterThan(9 * 60);
			expect(ttl).toBeLessThanOrEqual(10 * 60);
			// Neither the person nor the session is written out in the key.
			expect(key).not.toContain(person.id);
			expect(key).not.toContain(event.locals.session?.id ?? 'x');
		});
	});

	describe('for whom they hold', () => {
		it('only for the session that confirmed itself, not for another session of the same person', async () => {
			now = Date.now();
			const { person, authenticator } = await personWithPasskey();
			// A second sign-in of the same person, by code.
			const second = await call(t, '/sign-in/email-otp', {
				body: { email: person.email, otp: await requestCode(t, person.email) }
			});
			const secondCookie = cookieOf(second);
			expect(secondCookie).not.toBe('');

			const first = await eventFor(t, { person });
			const other = await eventFor(t, { person, cookie: secondCookie });
			expect(other.locals.session?.id).not.toBe(first.locals.session?.id);
			expect(other.locals.user?.id).toBe(person.id);

			await stepUp.confirmWithPasskey(first, await answer(first, authenticator));
			expect(await refusalOf(first)).toBeUndefined();
			expect(asksForStepUp(await refusalOf(other))).toBe(true);
		});

		it('only for the person, not for another person with a session of their own', async () => {
			now = Date.now();
			const { person, authenticator } = await personWithPasskey();
			const other = await createPerson(t);
			const event = await eventFor(t, { person });
			await stepUp.confirmWithPasskey(event, await answer(event, authenticator));
			expect(await refusalOf(event)).toBeUndefined();
			expect(asksForStepUp(await refusalOf(await eventFor(t, { person: other })))).toBe(true);
		});

		it('not by a session id and a person id that are put together by hand', async () => {
			now = Date.now();
			const { person, authenticator } = await personWithPasskey();
			const other = await createPerson(t);
			const event = await eventFor(t, { person });
			await stepUp.confirmWithPasskey(event, await answer(event, authenticator));
			const mixed = await eventFor(t, { person: other });
			// The session of the other person, with the identity of the one who confirmed.
			mixed.locals.user = event.locals.user;
			expect(asksForStepUp(await refusalOf(mixed))).toBe(true);
		});

		it('not after the session is gone: a new session of the same person starts without it', async () => {
			now = Date.now();
			const { person, authenticator } = await personWithPasskey();
			const event = await eventFor(t, { person });
			await stepUp.confirmWithPasskey(event, await answer(event, authenticator));
			await callHandler(t, '/sign-out', { cookie: person.cookie, body: {} });
			const again = await call(t, '/sign-in/email-otp', {
				body: { email: person.email, otp: await requestCode(t, person.email) }
			});
			const next = await eventFor(t, { person, cookie: cookieOf(again) });
			expect(asksForStepUp(await refusalOf(next))).toBe(true);
		});
	});

	describe('how often', () => {
		it('limits the tries of a person, and says when to come back', async () => {
			now = Date.now();
			const person = await createPerson(t);
			const event = await eventFor(t, { person });
			for (let attempt = 0; attempt < rateLimits.stepUpPerPerson.max; attempt++) {
				expect(await stepUp.confirmWithCode(event, 'nope')).toMatchObject({ reason: 'bad_format' });
			}
			const refused = await stepUp.confirmWithCode(event, 'nope');
			expect(refused).toEqual({
				ok: false,
				reason: 'rate_limited',
				retryAfterSeconds: rateLimits.stepUpPerPerson.window
			});
			// A challenge is a try as well.
			expect(await stepUp.passkeyOptions(event)).toMatchObject({ reason: 'rate_limited' });
			const response = stepUpResponse(refused);
			expect(response.status).toBe(429);
			expect(response.headers.get('retry-after')).toBe('900');
			// Another person is not held back by it.
			const other = await createPerson(t);
			expect(
				await stepUp.confirmWithCode(await eventFor(t, { person: other }), 'nope')
			).toMatchObject({
				reason: 'bad_format'
			});
		});
	});

	describe('the answers of the endpoints', () => {
		it.each([
			[{ ok: true } as const, 200],
			[{ ok: false, reason: 'wrong_code' } as const, 400],
			[{ ok: false, reason: 'challenge_expired' } as const, 400],
			[{ ok: false, reason: 'passkey_not_accepted' } as const, 400],
			[{ ok: false, reason: 'bad_format' } as const, 400],
			[{ ok: false, reason: 'too_many_attempts' } as const, 403],
			[{ ok: false, reason: 'no_passkey' } as const, 409],
			[{ ok: false, reason: 'rate_limited', retryAfterSeconds: 30 } as const, 429]
		])('say %j with the status %i and the reason as the code', async (result, status) => {
			const response = stepUpResponse(result);
			expect(response.status).toBe(status);
			expect(await response.json()).toEqual(result.ok ? { ok: true } : { code: result.reason });
		});
	});
});
