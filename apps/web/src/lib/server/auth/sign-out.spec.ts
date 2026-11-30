import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clientIpHeader } from './client-ip.ts';
import { createSignOut } from './sign-out.ts';
import { callHandler, createPerson, createTestAuth, jsonOf, type TestAuth } from './testing.ts';

describe('signing out', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	/** The request of the sign-out form: the cookie of the session, and an address that the client made up. */
	function eventFor(cookie: string, address = '10.1.2.3') {
		return {
			request: new Request(`${t.origin}/sign-out`, {
				method: 'POST',
				headers: { cookie, [clientIpHeader]: '6.6.6.6' }
			}),
			getClientAddress: () => address
		};
	}

	async function entries(actorId: string) {
		const { rows } = await t.database.pool.query<{ ip_hash: string | null; entity_id: string }>(
			"select ip_hash, entity_id from audit_log where action = 'auth.sign_out' and actor_id = $1",
			[actorId]
		);
		return rows;
	}

	it('ends the session and records who signed out, with the address the server saw', async () => {
		const person = await createPerson(t);
		const other = await createPerson(t);
		const signOut = createSignOut(t.auth);

		await signOut(eventFor(person.cookie));

		expect(
			await (await callHandler(t, '/get-session', { cookie: person.cookie })).json()
		).toBeNull();
		// Only that session: the other person is still signed in.
		expect(
			await jsonOf(await callHandler(t, '/get-session', { cookie: other.cookie }))
		).toMatchObject({
			user: { id: other.id }
		});

		const written = await entries(person.id);
		expect(written).toEqual([{ entity_id: person.id, ip_hash: t.hashIp('10.1.2.3') }]);
		expect(written[0]?.ip_hash).not.toBe(t.hashIp('6.6.6.6'));
		expect(await entries(other.id)).toEqual([]);
	});

	it('records nothing for a request without a session', async () => {
		const signOut = createSignOut(t.auth);
		const before = await t.database.pool.query(
			"select count(*) from audit_log where action = 'auth.sign_out'"
		);
		await signOut(eventFor(''));
		const after = await t.database.pool.query(
			"select count(*) from audit_log where action = 'auth.sign_out'"
		);
		expect(after.rows).toEqual(before.rows);
	});
});
