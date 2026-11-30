import type { RequestEvent } from '@sveltejs/kit';
import { createInvitation } from '@teach/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAuthServices } from './config.ts';
import { createKeyedHasher } from './keyed-hash.ts';
import { callHandler, createTestAuth, uniqueEmail, uniqueIp, type TestAuth } from './testing.ts';

const name = 'Ada Lovelace';

interface CookieCall {
	name: string;
	value: string;
	options: Record<string, unknown>;
}

describe('accepting an invitation for a request', () => {
	let t: TestAuth;
	let accept: ReturnType<typeof createAuthServices>['acceptInvitation'];
	const cookies: CookieCall[] = [];

	beforeAll(async () => {
		const base = await createTestAuth();
		// A SvelteKit request in progress, so that the cookie plugin has a response to write to.
		const current = {
			cookies: {
				set: vi.fn((name: string, value: string, options: Record<string, unknown>) => {
					cookies.push({ name, value, options });
				})
			}
		} as unknown as RequestEvent;
		const services = createAuthServices({
			db: base.database.db,
			redis: base.redis,
			mailer: base.mailer,
			origin: base.origin,
			secret: base.secret,
			keyPrefix: base.keyPrefix,
			getRequestEvent: () => current
		});
		t = { ...base, ...services, cleanup: base.cleanup };
		accept = services.acceptInvitation;
	});
	afterAll(() => t.cleanup());

	async function invite(): Promise<{ email: string; token: string }> {
		const email = uniqueEmail('accepts');
		const { token } = await createInvitation(
			t.database.db,
			{ email, role: 'member' },
			{ id: null },
			new Date()
		);
		return { email, token };
	}

	const eventFrom = (address: string, headers: Record<string, string> = {}) =>
		({
			request: new Request(`${t.origin}/invite/x`, { method: 'POST', headers }),
			getClientAddress: () => address
		}) as unknown as RequestEvent;

	it('creates the account, starts a session and puts the cookie on the response', async () => {
		const { email, token } = await invite();
		cookies.length = 0;

		const result = await accept(eventFrom(uniqueIp()), {
			token,
			name: '  Ada Lovelace ',
			locale: 'en',
			timeZone: 'Europe/Berlin'
		});
		expect(result.user).toMatchObject({ email, role: 'member' });

		const session = cookies.find((cookie) => cookie.name === 'better-auth.session_token');
		expect(session?.options).toMatchObject({
			httpOnly: true,
			sameSite: 'lax',
			path: '/',
			maxAge: 30 * 24 * 60 * 60
		});
		expect(session?.options.secure).toBeFalsy();

		const signedIn = await callHandler(t, '/get-session', {
			cookie: `${session?.name}=${session?.value}`
		});
		expect(await signedIn.json()).toMatchObject({
			user: { email, name, locale: 'en', timeZone: 'Europe/Berlin', role: 'member' }
		});
	});

	it('records the address the server saw, not one that the request claims', async () => {
		const { email, token } = await invite();
		const seen = '203.0.113.5';
		await accept(
			eventFrom(seen, { 'x-teach-client-ip': '198.51.100.9', 'x-forwarded-for': '198.51.100.8' }),
			{ token, name }
		);
		const { rows } = await t.database.pool.query<{ ip_hash: string }>(
			`select ip_hash from audit_log where action = 'invitation.accept'
			 and actor_id = (select id from "user" where email = $1)`,
			[email]
		);
		expect(rows[0]?.ip_hash).toBe(createKeyedHasher(t.secret, 'audit-ip')(seen));
	});

	it.each([
		['a token that does not exist', 'never-issued', 'INVITATION_NOT_FOUND'],
		['no token', '', undefined]
	])('refuses %s', async (_, token, code) => {
		const refusal = await accept(eventFrom(uniqueIp()), { token, name }).catch(
			(error: unknown) => error
		);
		expect(refusal).toBeInstanceOf(Error);
		if (code !== undefined) expect(refusal).toMatchObject({ body: { code } });
	});

	it('refuses a token that was used, as gone', async () => {
		const { token } = await invite();
		await accept(eventFrom(uniqueIp()), { token, name });
		const again = await accept(eventFrom(uniqueIp()), { token, name }).catch(
			(error: unknown) => error
		);
		expect(again).toMatchObject({ body: { code: 'INVITATION_ACCEPTED' }, statusCode: 410 });
	});

	it('refuses a language or time zone that does not exist', async () => {
		const { token } = await invite();
		for (const input of [
			{ token, name, locale: 'fr' as never },
			{ token, name, timeZone: 'Mars/Olympus' }
		]) {
			const refusal = await accept(eventFrom(uniqueIp()), input).catch((error: unknown) => error);
			expect(refusal).toBeInstanceOf(Error);
		}
		// The token is still good: nothing was used up.
		await expect(accept(eventFrom(uniqueIp()), { token, name })).resolves.toBeDefined();
	});

	it.each([
		['no name', ''],
		['only space', '   '],
		['a line break in the name', 'Ada\nLovelace'],
		['a name of 61 characters', 'a'.repeat(61)],
		['a name that is not text', 42 as never]
	])('refuses %s, and the token is still good', async (_, bad) => {
		const { email, token } = await invite();
		const refusal = await accept(eventFrom(uniqueIp()), { token, name: bad }).catch(
			(error: unknown) => error
		);
		expect(refusal).toBeInstanceOf(Error);
		const { rows } = await t.database.pool.query('select 1 from "user" where email = $1', [email]);
		expect(rows).toHaveLength(0);
		await expect(accept(eventFrom(uniqueIp()), { token, name })).resolves.toBeDefined();
	});

	it('stores the name that was typed in normal form and without the space around it', async () => {
		const { email, token } = await invite();
		await accept(eventFrom(uniqueIp()), { token, name: ' Zoe\u0308 \u00a0' });
		const { rows } = await t.database.pool.query<{ name: string }>(
			'select name from "user" where email = $1',
			[email]
		);
		expect(rows[0]?.name).toBe('Zo\u00eb');
	});

	it('writes the audit entry without the name', async () => {
		const { email, token } = await invite();
		await accept(eventFrom(uniqueIp()), { token, name: 'Ada Unmistakable' });
		const { rows } = await t.database.pool.query<{ detail: unknown }>(
			`select detail from audit_log where action = 'invitation.accept'
			 and actor_id = (select id from "user" where email = $1)`,
			[email]
		);
		expect(JSON.stringify(rows[0]?.detail)).toContain('named');
		expect(JSON.stringify(rows)).not.toContain('Unmistakable');
	});

	it('creates one account when the form is sent twice at once', async () => {
		const { email, token } = await invite();
		const results = await Promise.allSettled([
			accept(eventFrom(uniqueIp()), { token, name }),
			accept(eventFrom(uniqueIp()), { token, name })
		]);
		expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
		const refused = results.find((result) => result.status === 'rejected');
		expect(refused?.reason).toMatchObject({ body: { code: 'INVITATION_ACCEPTED' } });
		const { rows } = await t.database.pool.query('select 1 from "user" where email = $1', [email]);
		expect(rows).toHaveLength(1);
	});
});
