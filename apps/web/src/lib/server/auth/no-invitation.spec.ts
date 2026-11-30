import { isRedirect } from '@sveltejs/kit';
import { createInvitation, revokeInvitation } from '@teach/db';
import { isAPIError } from 'better-auth/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { acceptAction, type InviteDeps, type InviteEvent } from '../invite/page.ts';
import { clientIpHeader } from './client-ip.ts';
import {
	call,
	callHandler,
	createPerson,
	createTestAuth,
	uniqueEmail,
	uniqueIp,
	type TestAuth
} from './testing.ts';

// M1: "An address without an invitation cannot obtain an account, by any route."
//
// Every endpoint that the installed Better Auth has, the ones of its core and of the passkey,
// email code and invitation plugins, is called with what an address without an invitation
// could send, in each of the ways an address can lack one. Each is called through the
// front door (handler.ts, which answers 404 for most) and through the handler of Better
// Auth itself, as if no path were closed, and with and without the session of another
// person. The endpoints that have no HTTP route are called as server code would. After
// each, the table of users has gained no row.

interface Endpoint {
	path?: string;
	options?: { method?: string | string[] };
}

interface Scenario {
	name: string;
	/** The address that tries, which has no account. */
	email: string;
	/** What the address holds as an invitation token, if anything. */
	token: string;
	/** Checked afterwards, for the scenarios that leave something standing. */
	after?: () => Promise<void>;
}

const garbage = 'x'.repeat(43);

const names = [
	'no invitation at all',
	'only an expired invitation',
	'only a revoked invitation',
	'only an accepted invitation',
	'a valid invitation for another address'
] as const;

describe('an address without an invitation', () => {
	let t: TestAuth;
	let scenarios: Scenario[];
	let endpoints: [string, Endpoint][];
	/** The invitation of another address, which is valid and stays untouched. */
	let foreign: { email: string; token: string; id: string };

	const count = async (table: string) =>
		Number(
			(await t.database.pool.query<{ n: number }>(`select count(*)::int as n from "${table}"`))
				.rows[0]?.n
		);
	const rowsFor = async (email: string) =>
		(await t.database.pool.query('select 1 from "user" where email = $1', [email])).rowCount;

	/** What an address without an invitation could put into a request. */
	const body = (scenario: Scenario) => ({
		email: scenario.email,
		newEmail: scenario.email,
		otp: '123456',
		code: '123456',
		type: 'sign-in',
		token: scenario.token,
		name: 'Mallory',
		image: 'https://example.org/mallory.png',
		password: 'correct horse battery staple',
		newPassword: 'correct horse battery staple',
		currentPassword: 'correct horse battery staple',
		provider: 'github',
		providerId: 'github',
		callbackURL: '/',
		redirectTo: '/',
		id: 'x',
		role: 'admin',
		emailVerified: true,
		locale: 'en',
		timeZone: 'UTC',
		response: { id: 'x', rawId: 'x', type: 'public-key', response: {} }
	});

	async function invite(email: string) {
		const { invitation, token } = await createInvitation(
			t.database.db,
			{ email, role: 'member' },
			{ id: null },
			new Date()
		);
		return { id: invitation.id, token, email };
	}

	beforeAll(async () => {
		t = await createTestAuth();
		endpoints = Object.entries(t.auth.api as unknown as Record<string, Endpoint>);
		foreign = await invite(uniqueEmail('foreign'));

		const expired = await invite(uniqueEmail('expired'));
		await t.database.pool.query(
			"update invitation set expires_at = now() - interval '1 minute' where id = $1",
			[expired.id]
		);

		const revoked = await invite(uniqueEmail('revoked'));
		await revokeInvitation(t.database.db, revoked.id, { id: null }, new Date());

		// Accepted, and the account is gone since: the address has nothing but a used invitation.
		const used = await invite(uniqueEmail('used'));
		await t.auth.api.acceptInvitation({
			body: { token: used.token, name: 'Gone Person' },
			headers: new Headers({ [clientIpHeader]: uniqueIp() })
		});
		await t.database.pool.query('delete from "user" where email = $1', [used.email]);

		scenarios = [
			{ name: names[0], email: uniqueEmail('nobody'), token: garbage },
			{ name: names[1], email: expired.email, token: expired.token },
			{ name: names[2], email: revoked.email, token: revoked.token },
			{ name: names[3], email: used.email, token: used.token },
			{
				name: names[4],
				email: uniqueEmail('stranger'),
				token: foreign.token
			}
		];
	});
	afterAll(() => t.cleanup());

	it('has the endpoints that the installed Better Auth has: the list is long, and some have no route', () => {
		const withRoute = endpoints.filter(([, endpoint]) => endpoint.path !== undefined);
		const serverOnly = endpoints.filter(([, endpoint]) => endpoint.path === undefined);
		expect(withRoute.length).toBeGreaterThan(40);
		// The one door among them: no route, and called from server code alone.
		expect(serverOnly.map(([name]) => name)).toContain('acceptInvitation');
	});

	/**
	 * Calls one endpoint in every way that is reachable: through the front door and through
	 * the handler, as a read and as a write where it takes both, with the session of another
	 * person and without. Returns what the answers set as cookies.
	 */
	async function drive(
		scenario: Scenario,
		name: string,
		endpoint: Endpoint,
		session: string
	): Promise<string[]> {
		const sink = body(scenario);
		const cookies: string[] = [];
		if (endpoint.path === undefined) {
			// Server code: no request, as `auth.api` is called from a form action.
			const api = (t.auth.api as unknown as Record<string, (input: unknown) => Promise<unknown>>)[
				name
			];
			if (api === undefined) throw new Error(`No ${name}`);
			// Another address's valid token is for the one door, which is tried with it apart.
			const input = {
				body: name === 'acceptInvitation' ? { token: scenario.token, name: 'Mallory' } : sink,
				query: sink,
				headers: new Headers({ [clientIpHeader]: uniqueIp() })
			};
			if (name === 'acceptInvitation' && scenario.token === foreign.token) return cookies;
			await api(input).catch((error: unknown) => {
				if (!isAPIError(error)) throw error;
			});
			return cookies;
		}

		const concrete = endpoint.path.replace(':id', 'github').replace(':token', scenario.token);
		const methods = [endpoint.options?.method ?? 'POST'].flat();
		for (const send of [call, callHandler]) {
			for (const method of methods) {
				for (const cookie of [undefined, session]) {
					const get = method === 'GET';
					const query = new URLSearchParams(
						Object.entries(sink).flatMap(([key, value]) =>
							typeof value === 'object' ? [] : [[key, String(value)]]
						)
					);
					const response = await send(t, get ? `${concrete}?${query}` : concrete, {
						method: get ? 'GET' : 'POST',
						body: get ? undefined : sink,
						cookie,
						ip: uniqueIp()
					});
					cookies.push(...response.headers.getSetCookie());
				}
			}
		}
		return cookies;
	}

	names.forEach((label, index) => {
		it(`creates no account through any endpoint, with ${label}`, async () => {
			const scenario = scenarios[index];
			if (scenario === undefined) throw new Error('No scenario');
			const accounts = await count('account');
			const driven: string[] = [];

			for (const [name, endpoint] of endpoints) {
				// A session of its own for each endpoint: some of them end the one they are given.
				const person = await createPerson(t);
				const users = await count('user');
				const cookies = await drive(scenario, name, endpoint, person.cookie);
				driven.push(name);
				// No session for an address that has no account, and no row for it.
				expect(await rowsFor(scenario.email), `${scenario.name}: ${name}`).toBe(0);
				expect(await count('user'), `${scenario.name}: ${name}`).toBe(users);
				expect(
					cookies.filter((line) => /session_token=[^;]/.test(line)),
					`${scenario.name}: ${name} set a session`
				).toEqual([]);
			}

			expect(await count('account')).toBe(accounts);
			// Nothing was left out: every endpoint was driven.
			expect(driven.sort()).toEqual(endpoints.map(([name]) => name).sort());
		});
	});

	it('leaves the valid invitation of another address pending, and that address without an account', async () => {
		const { rows } = await t.database.pool.query<{
			accepted_at: Date | null;
			revoked_at: Date | null;
		}>('select accepted_at, revoked_at from invitation where id = $1', [foreign.id]);
		expect(rows).toEqual([{ accepted_at: null, revoked_at: null }]);
		expect(await rowsFor(foreign.email)).toBe(0);
	});

	it('refuses a code that is valid, for an address that has no account, and creates none', async () => {
		for (const scenario of scenarios) {
			// The one way a person who has no account could have a code at all: asked for by server code.
			const otp = await t.auth.api.createVerificationOTP({
				body: { email: scenario.email, type: 'sign-in' }
			});
			expect(otp).toMatch(/^\d{6}$/);
			const before = await count('user');
			for (const send of [call, callHandler]) {
				const response = await send(t, '/sign-in/email-otp', {
					body: { email: scenario.email, otp, name: 'Mallory', role: 'admin' },
					ip: uniqueIp()
				});
				expect(response.status, scenario.name).toBeGreaterThanOrEqual(400);
				expect(response.headers.getSetCookie(), scenario.name).toEqual([]);
			}
			expect(await count('user'), scenario.name).toBe(before);
			expect(await rowsFor(scenario.email), scenario.name).toBe(0);
		}
	});

	it('refuses every route to a user at the one place that all of them pass', async () => {
		const context = await t.auth.$context;
		const before = await count('user');
		await expect(
			context.internalAdapter.createUser(
				{ email: uniqueEmail('direct'), name: 'Mallory', emailVerified: true },
				{ method: 'email-otp' }
			)
		).rejects.toMatchObject({ body: { code: 'ACCOUNTS_BY_INVITATION_ONLY' } });
		expect(await count('user')).toBe(before);
	});

	it('creates the account of the invited address and no other, whatever else the request says', async () => {
		const invited = await invite(uniqueEmail('invited'));
		const claimed = uniqueEmail('claimed');
		const before = await count('user');
		const accepted = await t.auth.api.acceptInvitation({
			// An address and a role in the request are not read: the invitation has both.
			body: { token: invited.token, name: 'Ada', email: claimed, role: 'admin' } as never,
			headers: new Headers({ [clientIpHeader]: uniqueIp() })
		});
		expect(accepted.user.email).toBe(invited.email);
		expect(accepted.user.role).toBe('member');
		expect(await count('user')).toBe(before + 1);
		expect(await rowsFor(invited.email)).toBe(1);
		expect(await rowsFor(claimed)).toBe(0);
	});

	describe('the form of an invitation link', () => {
		let deps: InviteDeps;

		beforeAll(() => {
			deps = {
				db: t.database.db,
				open: t.openInvitation,
				accept: t.acceptInvitation,
				locale: () => 'de'
			};
		});

		function formFor(token: string, name = 'Ada') {
			const url = new URL(`${t.origin}/invite/${token}`);
			return {
				locals: { theme: 'system', user: null, session: null },
				params: { token },
				url,
				request: new Request(url, { method: 'POST', body: new URLSearchParams({ name }) }),
				getClientAddress: () => uniqueIp(),
				setHeaders: () => {}
			} as unknown as InviteEvent;
		}

		/** What the action does: a failure it returns, or the place it redirects to. */
		async function outcomeOf(token: string) {
			try {
				const result = (await acceptAction(deps, formFor(token))) as { status: number };
				return { status: result.status };
			} catch (thrown) {
				if (!isRedirect(thrown)) throw thrown;
				return { redirect: thrown.location };
			}
		}

		it('creates no account for a token that is unknown, ran out, was withdrawn or was used', async () => {
			const before = await count('user');
			for (const scenario of scenarios.slice(0, 4)) {
				const outcome = await outcomeOf(scenario.token);
				expect(outcome, scenario.name).toHaveProperty('status');
				expect(await rowsFor(scenario.email), scenario.name).toBe(0);
			}
			expect(await count('user')).toBe(before);
		});

		it('makes one account when the same form is sent twice at once, and says the second is used', async () => {
			const invited = await invite(uniqueEmail('twice'));
			const outcomes = await Promise.all([outcomeOf(invited.token), outcomeOf(invited.token)]);
			expect(outcomes.filter((outcome) => 'redirect' in outcome)).toEqual([
				{ redirect: '/welcome' }
			]);
			expect(outcomes.filter((outcome) => 'status' in outcome)).toHaveLength(1);
			expect(await rowsFor(invited.email)).toBe(1);
		});
	});

	describe('two accepts of one invitation at once', () => {
		it('produce one account, one acceptance and one refusal for each of the others', async () => {
			for (const attempts of [2, 6]) {
				const invited = await invite(uniqueEmail('race'));
				const before = await count('user');
				const results = await Promise.allSettled(
					Array.from({ length: attempts }, (_, index) =>
						t.auth.api.acceptInvitation({
							body: { token: invited.token, name: `Racer ${index}` },
							headers: new Headers({ [clientIpHeader]: uniqueIp() })
						})
					)
				);

				expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
				for (const result of results) {
					if (result.status === 'fulfilled') continue;
					expect(isAPIError(result.reason)).toBe(true);
					expect(['INVITATION_ACCEPTED', 'INVITATION_ACCOUNT_EXISTS']).toContain(
						(result.reason as { body: { code: string } }).body.code
					);
				}
				expect(await count('user')).toBe(before + 1);
				expect(await rowsFor(invited.email)).toBe(1);
				const { rows } = await t.database.pool.query<{ n: number }>(
					"select count(*)::int as n from audit_log where action = 'invitation.accept' and entity_id = $1",
					[invited.id]
				);
				expect(rows[0]?.n).toBe(1);
			}
		});
	});
});
