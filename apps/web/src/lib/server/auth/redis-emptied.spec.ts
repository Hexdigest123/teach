import { isHttpError } from '@sveltejs/kit';
import { createInvitation } from '@teach/db';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STEP_UP_REQUIRED } from '#lib/step-up.ts';
import { eventFor, registerPasskeyFor, thrownBy } from '../settings/testing.ts';
import { clientIpHeader } from './client-ip.ts';
import {
	call,
	callHandler,
	cookieOf,
	createPerson,
	createTestAuth,
	jsonOf,
	requestCode,
	uniqueEmail,
	uniqueIp,
	type TestAuth
} from './testing.ts';
import { createVirtualAuthenticator, type VirtualAuthenticator } from './virtual-authenticator.ts';

// M1: "With Redis emptied, people are signed out and nothing else breaks."
//
// The real services run on a logical database of Redis that this test owns and nothing
// else uses, so that the whole of it can be emptied without touching the database that
// the rest of the development stack shares. It is emptied with SCAN and UNLINK and never
// with FLUSHDB or FLUSHALL, which is what a restart of Redis without persistence does to
// what the app keeps there: sessions, the proofs of the step-up check, its challenges,
// and the counters of the rate limits. Users, passkeys, invitations, audit entries and the
// codes, which the plan keeps in PostgreSQL, stay.
const database = 9;

async function allKeys(redis: Redis): Promise<string[]> {
	const found: string[] = [];
	let cursor = '0';
	do {
		const [next, keys] = await redis.scan(cursor, 'COUNT', 500);
		cursor = next;
		found.push(...keys);
	} while (cursor !== '0');
	return found;
}

async function emptyDatabase(redis: Redis): Promise<void> {
	const keys = await allKeys(redis);
	if (keys.length > 0) await redis.unlink(...keys);
}

describe('with Redis emptied', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth({ redisDatabase: database });
		// What a crashed run of a test may have left is cleared; anything else is not ours to remove.
		const left = await allKeys(t.redis);
		const foreign = left.filter((key) => !key.startsWith('auth:test-'));
		expect(foreign, `Redis database ${database} is in use by something else`).toEqual([]);
		await emptyDatabase(t.redis);
	});
	afterAll(() => t.cleanup());

	async function signInWithPasskey(authenticator: VirtualAuthenticator) {
		const options = await call(t, '/passkey/generate-authenticate-options');
		const response = await call(t, '/passkey/verify-authentication', {
			cookie: cookieOf(options),
			body: { response: authenticator.authenticate((await jsonOf(options)) as never) }
		});
		return { status: response.status, cookie: cookieOf(response) };
	}

	const sessionOf = async (cookie: string) =>
		(await callHandler(t, '/get-session', { cookie })).json() as Promise<{
			user: { id: string };
			session: { id: string };
		} | null>;

	async function stored() {
		const query = async (sql: string) =>
			(await t.database.pool.query<Record<string, unknown>>(sql)).rows;
		return {
			users: await query('select id, email, role from "user" order by id'),
			passkeys: await query('select id, user_id, credential_id, name from passkey order by id'),
			invitations: await query(
				'select id, email, accepted_at, revoked_at, expires_at from invitation order by id'
			),
			audit: await query('select id, action, actor_id from audit_log order by id')
		};
	}

	it('signs people out, and loses neither accounts, passkeys, invitations nor the audit log', async () => {
		// Before: Ada, who has a passkey and signs in with it, confirms it is her for a sensitive
		// action and has a challenge open. Bob has asked for a code, as far as the limit allows.
		const ada = await createPerson(t, { name: 'Ada' });
		const adaKey = createVirtualAuthenticator(t.origin);
		expect((await registerPasskeyFor(t, ada, adaKey, 'Ada laptop')).status).toBe(200);
		const adaIn = await signInWithPasskey(adaKey);
		expect(adaIn.status).toBe(200);
		const adaSession = (await sessionOf(adaIn.cookie))?.session.id ?? '';
		expect(adaSession).not.toBe('');

		const adaEvent = await eventFor(t, { person: ada, cookie: adaIn.cookie });
		const first = await t.stepUp.passkeyOptions(adaEvent);
		if (!first.ok) throw new Error(first.reason);
		expect(
			(
				await t.stepUp.confirmWithPasskey(adaEvent, {
					response: adaKey.authenticate(first.options)
				})
			).ok
		).toBe(true);
		expect(await t.stepUp.isFresh(ada.id, adaSession)).toBe(true);
		const open = await t.stepUp.passkeyOptions(adaEvent);
		if (!open.ok) throw new Error(open.reason);

		const bob = await createPerson(t, { name: 'Bob' });
		let lastCode = '';
		for (let asked = 0; asked < 3; asked++) lastCode = await requestCode(t, bob.email);
		const refused = await call(t, '/email-otp/send-verification-otp', {
			body: { email: bob.email, type: 'sign-in' },
			ip: uniqueIp()
		});
		expect(refused.status).toBe(429);

		const pat = uniqueEmail('pat');
		const { token: patToken } = await createInvitation(
			t.database.db,
			{ email: pat, role: 'member' },
			{ id: null },
			new Date()
		);

		// Both are signed in now.
		expect(await sessionOf(ada.cookie)).toMatchObject({ user: { id: ada.id } });
		expect(await sessionOf(adaIn.cookie)).toMatchObject({ user: { id: ada.id } });
		expect(await sessionOf(bob.cookie)).toMatchObject({ user: { id: bob.id } });

		const before = await stored();
		const keys = await allKeys(t.redis);
		expect(keys.length).toBeGreaterThan(0);
		// Everything the app keeps in Redis is under the prefix of Better Auth: nothing is left over.
		expect(keys.filter((key) => !key.startsWith(t.keyPrefix))).toEqual([]);

		// --- Redis is emptied. ---
		await emptyDatabase(t.redis);
		expect(await t.redis.dbsize()).toBe(0);

		// Signed out: every session, each of the same person, is unknown now.
		expect(await sessionOf(ada.cookie)).toBeNull();
		expect(await sessionOf(adaIn.cookie)).toBeNull();
		expect(await sessionOf(bob.cookie)).toBeNull();
		expect((await eventFor(t, { person: ada, cookie: adaIn.cookie })).locals.user).toBeNull();

		// Nothing else is gone.
		expect(await stored()).toEqual(before);

		// The proof of the step-up check and the open challenge went with it.
		expect(await t.stepUp.isFresh(ada.id, adaSession)).toBe(false);
		const stale = await thrownBy(() => t.stepUp.require(adaEvent));
		expect(isHttpError(stale) && stale.status).toBe(403);
		expect((stale as { body: { code?: string } }).body.code).toBe(STEP_UP_REQUIRED);
		expect(
			await t.stepUp.confirmWithPasskey(adaEvent, { response: adaKey.authenticate(open.options) })
		).toMatchObject({ ok: false, reason: 'challenge_expired' });

		// Ada signs in again with her passkey, and is asked to confirm it is her again.
		const again = await signInWithPasskey(adaKey);
		expect(again.status).toBe(200);
		expect(await sessionOf(again.cookie)).toMatchObject({ user: { id: ada.id } });
		const newEvent = await eventFor(t, { person: ada, cookie: again.cookie });
		const asked = await thrownBy(() => t.stepUp.require(newEvent));
		expect(isHttpError(asked) && asked.status).toBe(403);
		const options = await t.stepUp.passkeyOptions(newEvent);
		if (!options.ok) throw new Error(options.reason);
		expect(
			(
				await t.stepUp.confirmWithPasskey(newEvent, {
					response: adaKey.authenticate(options.options)
				})
			).ok
		).toBe(true);
		await expect(t.stepUp.require(newEvent)).resolves.toBeUndefined();

		// Bob signs in with a code. The code he asked for before is still good, because codes
		// are kept in PostgreSQL.
		const bobIn = await call(t, '/sign-in/email-otp', {
			body: { email: bob.email, otp: lastCode },
			ip: uniqueIp()
		});
		expect(bobIn.status).toBe(200);
		expect(await sessionOf(cookieOf(bobIn))).toMatchObject({ user: { id: bob.id } });

		// The counters of the limits went too, which is expected: the request for a code that the
		// limit refused before is answered now, and the code it mails signs Bob in again.
		const code = await requestCode(t, bob.email);
		const second = await call(t, '/sign-in/email-otp', {
			body: { email: bob.email, otp: code },
			ip: uniqueIp()
		});
		expect(second.status).toBe(200);

		// An invitation that was pending can be accepted.
		const accepted = await t.auth.api.acceptInvitation({
			body: { token: patToken, name: 'Pat' },
			headers: new Headers({ [clientIpHeader]: uniqueIp() })
		});
		expect(accepted.user.email).toBe(pat);

		// And the audit log goes on: what happened before is still the start of it.
		const after = await stored();
		expect(after.audit.slice(0, before.audit.length)).toEqual(before.audit);
		const actions = after.audit.slice(before.audit.length).map((row) => String(row.action));
		for (const action of ['auth.sign_in.passkey', 'auth.sign_in.code', 'invitation.accept']) {
			expect(actions).toContain(action);
		}
	});
});
