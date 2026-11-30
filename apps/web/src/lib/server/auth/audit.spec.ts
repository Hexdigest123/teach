import type { RequestEvent } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createKeyedHasher } from './keyed-hash.ts';
import {
	call,
	callHandler,
	cookieOf,
	createPerson,
	createTestAuth,
	jsonOf,
	requestCode,
	uniqueIp,
	type TestAuth
} from './testing.ts';
import { createVirtualAuthenticator } from './virtual-authenticator.ts';

interface Entry {
	actor_id: string | null;
	action: string;
	entity_type: string | null;
	entity_id: string | null;
	detail: Record<string, unknown>;
	ip_hash: string | null;
}

describe('the audit log', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	/** The entries of one kind, oldest first. */
	async function entries(action: string, actorId?: string): Promise<Entry[]> {
		const { rows } = await t.database.pool.query<Entry>(
			`select actor_id, action, entity_type, entity_id, detail, ip_hash from audit_log
			 where action = $1 and ($2::uuid is null or actor_id = $2) order by id`,
			[action, actorId ?? null]
		);
		return rows;
	}

	it('records a sign-in with a code, and announces it by mail', async () => {
		const person = await createPerson(t);
		const ip = uniqueIp();
		const before = t.mailer.sent.length;
		const code = await requestCode(t, person.email);
		const response = await call(t, '/sign-in/email-otp', {
			body: { email: person.email, otp: code },
			ip
		});
		expect(response.status).toBe(200);

		const [entry, ...others] = await entries('auth.sign_in.code', person.id);
		expect(others).toEqual([]);
		expect(entry).toMatchObject({
			actor_id: person.id,
			entity_type: 'user',
			entity_id: person.id
		});

		// The announcement follows the code: [code mail, announcement].
		const sent = await t.mailer.waitFor(before + 2);
		expect(sent[before]?.kind).toBe('sign-in-code');
		expect(sent[before + 1]).toMatchObject({
			kind: 'code-sign-in',
			to: person.email,
			locale: 'de',
			data: { settingsLink: `${t.origin}/settings`, timeZone: 'UTC' }
		});
	});

	it('records nothing for a sign-in that failed', async () => {
		const person = await createPerson(t);
		await requestCode(t, person.email);
		const before = (await entries('auth.sign_in.code', person.id)).length;
		const response = await call(t, '/sign-in/email-otp', {
			body: { email: person.email, otp: '000000' }
		});
		expect(response.ok).toBe(false);
		expect(await entries('auth.sign_in.code', person.id)).toHaveLength(before);
	});

	it('records a sign-in with a passkey, and a passkey that was added', async () => {
		const person = await createPerson(t);
		const authenticator = createVirtualAuthenticator(t.origin);

		const registerOptions = await call(t, '/passkey/generate-register-options', {
			cookie: person.cookie
		});
		const registered = await call(t, '/passkey/verify-registration', {
			cookie: `${person.cookie}; ${cookieOf(registerOptions)}`,
			body: { response: authenticator.register((await jsonOf(registerOptions)) as never) }
		});
		expect(registered.status).toBe(200);

		const authOptions = await call(t, '/passkey/generate-authenticate-options');
		const signedIn = await call(t, '/passkey/verify-authentication', {
			cookie: cookieOf(authOptions),
			body: { response: authenticator.authenticate((await jsonOf(authOptions)) as never) }
		});
		expect(signedIn.status).toBe(200);

		const [added] = await entries('auth.passkey.add', person.id);
		expect(added).toMatchObject({
			entity_type: 'passkey',
			detail: { device_type: 'singleDevice' }
		});
		// Neither the credential nor its public key is written down.
		expect(JSON.stringify(added)).not.toContain(authenticator.credentialId);
		const [signIn] = await entries('auth.sign_in.passkey', person.id);
		expect(signIn).toMatchObject({ entity_type: 'user', entity_id: person.id });
	});

	it('records signing out and ending sessions, with who did it', async () => {
		const person = await createPerson(t);
		const second = await createPerson(t);

		const out = await callHandler(t, '/sign-out', {
			method: 'POST',
			body: {},
			cookie: second.cookie
		});
		expect(out.status).toBe(200);
		expect(await entries('auth.sign_out', second.id)).toHaveLength(1);

		const others = await callHandler(t, '/revoke-other-sessions', {
			method: 'POST',
			body: {},
			cookie: person.cookie
		});
		expect(others.status).toBe(200);
		const all = await callHandler(t, '/revoke-sessions', {
			method: 'POST',
			body: {},
			cookie: person.cookie
		});
		expect(all.status).toBe(200);

		const revoked = await entries('auth.session.revoke', person.id);
		expect(revoked.map((entry) => entry.detail.scope)).toEqual(['others', 'all']);
	});

	it('does not record a sign-out that nobody asked for', async () => {
		const before = (await entries('auth.sign_out')).length;
		await callHandler(t, '/sign-out', { method: 'POST', body: {} });
		expect(await entries('auth.sign_out')).toHaveLength(before);
	});

	it('records accepting an invitation, with the person who accepted it as the actor', async () => {
		const person = await createPerson(t);
		const [entry] = await entries('invitation.accept', person.id);
		expect(entry).toMatchObject({
			actor_id: person.id,
			entity_type: 'invitation',
			detail: { role: 'member', user_id: person.id }
		});
		// The request of createPerson carried an address, so the entry has a hash of it.
		expect(entry?.ip_hash).toMatch(/^[0-9a-f]{64}$/);
	});

	describe('the address', () => {
		const ipHashOf = async (email: string, ip: string): Promise<string | null> => {
			const code = await requestCode(t, email);
			await call(t, '/sign-in/email-otp', { body: { email, otp: code }, ip });
			const { rows } = await t.database.pool.query<{ ip_hash: string | null }>(
				`select ip_hash from audit_log where action = 'auth.sign_in.code'
				 and actor_id = (select id from "user" where email = $1) order by id desc limit 1`,
				[email]
			);
			return rows[0]?.ip_hash ?? null;
		};

		it('is kept as a keyed hash and never as itself', async () => {
			const person = await createPerson(t);
			const ip = '203.0.113.77';
			const hash = await ipHashOf(person.email, ip);

			expect(hash).toBe(createKeyedHasher(t.secret, 'audit-ip')(ip));
			expect(hash).toMatch(/^[0-9a-f]{64}$/);
			const { rows } = await t.database.pool.query<{ everything: string }>(
				'select audit_log::text as everything from audit_log where actor_id = $1',
				[person.id]
			);
			for (const row of rows) expect(row.everything).not.toContain(ip);
		});

		it('is the same hash for the same address and another for another', async () => {
			const person = await createPerson(t);
			const first = await ipHashOf(person.email, '203.0.113.10');
			const again = await ipHashOf(person.email, '203.0.113.10');
			const other = await ipHashOf(person.email, '203.0.113.11');
			expect(again).toBe(first);
			expect(other).not.toBe(first);
		});

		it('is the same for the addresses of one IPv6 network', async () => {
			const person = await createPerson(t);
			const first = await ipHashOf(person.email, '2001:db8:1:2:aaaa::1');
			const second = await ipHashOf(person.email, '2001:db8:1:2:bbbb::9');
			const elsewhere = await ipHashOf(person.email, '2001:db8:1:3::1');
			expect(second).toBe(first);
			expect(elsewhere).not.toBe(first);
		});

		it('depends on the secret: with another secret the hashes differ', async () => {
			const other = await createTestAuth();
			try {
				const person = await createPerson(t);
				const ip = '203.0.113.50';
				const mine = await ipHashOf(person.email, ip);
				expect(mine).not.toBe(createKeyedHasher(other.secret, 'audit-ip')(ip));
				// And the hash for another purpose is another hash.
				expect(mine).not.toBe(createKeyedHasher(t.secret, 'rate-limit')(ip));
			} finally {
				await other.cleanup();
			}
		});

		it('is absent when the server did not say where the client is', async () => {
			await t.auditor.record({ actorId: null, action: 'test.no_address' });
			const [entry] = await entries('test.no_address');
			expect(entry?.ip_hash).toBeNull();
		});
	});

	describe('from a request event', () => {
		const eventFor = (userId: string | undefined, address: string | undefined) =>
			({
				locals: { theme: 'system', user: userId ? { id: userId } : null, session: null },
				getClientAddress: () => {
					if (address === undefined) throw new Error('no address');
					return address;
				}
			}) as unknown as RequestEvent;

		it('takes the actor from the signed-in person and the address from the connection', async () => {
			const person = await createPerson(t);
			await t.auditor.fromEvent(eventFor(person.id, '203.0.113.99'), {
				action: 'test.from_event',
				entityType: 'thing',
				entityId: '7',
				detail: { note: 'x' }
			});
			const [entry] = await entries('test.from_event', person.id);
			expect(entry).toMatchObject({
				actor_id: person.id,
				entity_type: 'thing',
				entity_id: '7',
				detail: { schema_version: 1, note: 'x' }
			});
			expect(entry?.ip_hash).toBe(createKeyedHasher(t.secret, 'audit-ip')('203.0.113.99'));
		});

		it('writes a null actor for nobody, and no hash where there is no address', async () => {
			await t.auditor.fromEvent(eventFor(undefined, undefined), { action: 'test.anonymous' });
			const [entry] = await entries('test.anonymous');
			expect(entry).toMatchObject({ actor_id: null, ip_hash: null });
		});
	});

	it('does not hold the code of a sign-in', async () => {
		const person = await createPerson(t);
		const code = await requestCode(t, person.email);
		await call(t, '/sign-in/email-otp', { body: { email: person.email, otp: code } });

		const { rows } = await t.database.pool.query<{ everything: string }>(
			'select audit_log::text as everything from audit_log'
		);
		for (const row of rows) expect(row.everything).not.toContain(`"${code}"`);
	});
});
