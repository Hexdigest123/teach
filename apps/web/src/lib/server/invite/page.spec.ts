import { isRedirect, type RequestEvent } from '@sveltejs/kit';
import { INVITATION_VALID_DAYS, type Locale } from '@teach/core';
import { createInvitation, revokeInvitation } from '@teach/db';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAuthServices } from '../auth/config.ts';
import { rateLimits } from '../auth/rate-limit.ts';
import {
	createPerson,
	createTestAuth,
	uniqueEmail,
	uniqueIp,
	type TestAuth,
	type TestPerson
} from '../auth/testing.ts';
import type { SessionUser } from '../auth/types.ts';
import { acceptAction, loadInvitation, type InviteDeps, type InviteEvent } from './page.ts';

const DAY = 24 * 60 * 60 * 1000;

describe('the page of an invitation link', () => {
	let t: TestAuth;
	let inviter: TestPerson;
	let deps: InviteDeps;
	let language: Locale = 'de';
	const cookies: { name: string; value: string }[] = [];

	beforeAll(async () => {
		const base = await createTestAuth();
		// A SvelteKit request in progress, so that the cookie plugin has a response to write to.
		const current = {
			cookies: {
				set: vi.fn((name: string, value: string) => {
					cookies.push({ name, value });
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
		deps = {
			db: t.database.db,
			open: services.openInvitation,
			accept: services.acceptInvitation,
			locale: () => language
		};
		inviter = await createPerson(t, { role: 'admin', name: 'Ada Admin' });
	});
	afterAll(() => t.cleanup());
	afterEach(() => {
		vi.restoreAllMocks();
		language = 'de';
		cookies.length = 0;
	});

	async function invite(): Promise<{ email: string; token: string; id: string }> {
		const email = uniqueEmail('invited');
		const { invitation, token } = await createInvitation(
			t.database.db,
			{ email, role: 'member' },
			{ id: inviter.id },
			new Date()
		);
		return { email, token, id: invitation.id };
	}

	function eventFor(
		token: string,
		options: { user?: SessionUser | null; fields?: Record<string, string>; ip?: string } = {}
	) {
		const { user = null, fields, ip = uniqueIp() } = options;
		const url = new URL(`${t.origin}/invite/${token}`);
		const setHeaders = vi.fn();
		const event = {
			locals: { theme: 'system', user, session: null },
			params: { token },
			url,
			request: new Request(url, {
				method: fields === undefined ? 'GET' : 'POST',
				body: fields === undefined ? undefined : new URLSearchParams(fields)
			}),
			getClientAddress: () => ip,
			setHeaders
		} as unknown as InviteEvent;
		return { event, setHeaders };
	}

	/** What an action returns: its failure, or the place it redirects to. */
	async function outcomeOf(run: () => Promise<unknown>) {
		try {
			const result = (await run()) as { status: number; data: unknown };
			return { status: result.status, data: result.data };
		} catch (thrown) {
			if (!isRedirect(thrown)) throw thrown;
			return { redirect: thrown.location, status: thrown.status };
		}
	}

	const submit = (token: string, fields: Record<string, string>, user: SessionUser | null = null) =>
		outcomeOf(() => acceptAction(deps, eventFor(token, { fields, user }).event));

	const userRow = async (email: string) =>
		(
			await t.database.pool.query<{ name: string; locale: string; time_zone: string }>(
				'select name, locale, time_zone from "user" where email = $1',
				[email]
			)
		).rows;

	const sessionUser = (person: { id: string; email: string }): SessionUser => ({
		...person,
		name: 'Ada Admin',
		role: 'admin',
		locale: 'de',
		timeZone: 'UTC'
	});

	describe('when it is opened', () => {
		it('shows a good link with the address, who invited, and when it ends, and keeps the page out of caches', async () => {
			const { email, token } = await invite();
			const { event, setHeaders } = eventFor(token);

			const view = await loadInvitation(deps, event);

			expect(view).toMatchObject({ state: 'valid', email, inviter: 'Ada Admin' });
			const { expiresAt } = view as { expiresAt: string };
			expect(new Date(expiresAt).getTime() - Date.now()).toBeGreaterThan(
				(INVITATION_VALID_DAYS - 1) * DAY
			);
			expect(setHeaders).toHaveBeenCalledWith({
				'cache-control': 'no-store',
				'referrer-policy': 'no-referrer'
			});
		});

		it('does not name an inviter who has no name', async () => {
			const { token } = await invite();
			await t.database.pool.query('update "user" set name = $1 where id = $2', ['', inviter.id]);
			try {
				expect(await loadInvitation(deps, eventFor(token).event)).toMatchObject({
					state: 'valid',
					inviter: null
				});
			} finally {
				await t.database.pool.query('update "user" set name = $1 where id = $2', [
					'Ada Admin',
					inviter.id
				]);
			}
		});

		it('says expired for an invitation that ran out', async () => {
			const { token, id } = await invite();
			await t.database.pool.query(
				"update invitation set expires_at = now() - interval '1 minute' where id = $1",
				[id]
			);
			expect(await loadInvitation(deps, eventFor(token).event)).toEqual({ state: 'expired' });
		});

		it('says the same for a link that is unknown, used or withdrawn', async () => {
			const used = await invite();
			await acceptAction(deps, eventFor(used.token, { fields: { name: 'Ada' } }).event).catch(
				() => undefined
			);
			const withdrawn = await invite();
			await revokeInvitation(t.database.db, withdrawn.id, { id: inviter.id }, new Date());

			const views = await Promise.all(
				[used.token, withdrawn.token, 'a-token-that-was-never-issued'].map((token) =>
					loadInvitation(deps, eventFor(token).event)
				)
			);
			expect(views).toEqual([{ state: 'invalid' }, { state: 'invalid' }, { state: 'invalid' }]);
		});

		it('never puts the token into what the page receives', async () => {
			const { token } = await invite();
			expect(JSON.stringify(await loadInvitation(deps, eventFor(token).event))).not.toContain(
				token
			);
		});

		it('refuses the eleventh visit from one address, and only that address', async () => {
			const { token } = await invite();
			const ip = uniqueIp();
			for (let visit = 0; visit < rateLimits.invitationOpenPerIp.max; visit++) {
				expect(await loadInvitation(deps, eventFor(token, { ip }).event)).toMatchObject({
					state: 'valid'
				});
			}
			expect(await loadInvitation(deps, eventFor(token, { ip }).event)).toEqual({
				state: 'rate-limited'
			});
			expect(await loadInvitation(deps, eventFor(token, { ip: uniqueIp() }).event)).toMatchObject({
				state: 'valid'
			});
		});

		it('does not show the invitation to someone who is signed in, and does not look it up', async () => {
			const { token } = await invite();
			const open = vi.fn(deps.open);
			const view = await loadInvitation(
				{ ...deps, open },
				eventFor(token, { user: sessionUser(inviter) }).event
			);
			expect(view).toEqual({ state: 'signed-in' });
			expect(open).not.toHaveBeenCalled();
		});

		it('says that something failed when the lookup does, and logs nothing that names the link', async () => {
			const { token } = await invite();
			const log = vi.spyOn(console, 'error').mockImplementation(() => {});
			const broken: InviteDeps = {
				...deps,
				open: () => Promise.reject(new Error(`could not read invitation ${token}`))
			};
			expect(await loadInvitation(broken, eventFor(token).event)).toEqual({ state: 'failed' });
			expect(log).toHaveBeenCalledOnce();
			expect(JSON.stringify(log.mock.calls)).not.toContain(token);
		});
	});

	describe('when the form is sent', () => {
		it('creates the account with the name, the language of the page and the time zone of the browser, and leads to the welcome page', async () => {
			const { email, token } = await invite();
			language = 'en';

			const outcome = await submit(token, {
				name: '  Grace Hopper ',
				timeZone: 'America/New_York'
			});

			expect(outcome).toEqual({ redirect: '/welcome', status: 303 });
			expect(await userRow(email)).toEqual([
				{ name: 'Grace Hopper', locale: 'en', time_zone: 'America/New_York' }
			]);
			// The session started: its cookie went to the response.
			expect(cookies.some((cookie) => cookie.name === 'better-auth.session_token')).toBe(true);
		});

		it.each([
			['no time zone', undefined],
			['one that does not exist', 'Mars/Olympus'],
			['an empty one', ''],
			['a very long one', 'Europe/'.padEnd(500, 'x')]
		])('starts the account in UTC for %s', async (_, timeZone) => {
			const { email, token } = await invite();
			const fields: Record<string, string> = { name: 'Ada' };
			if (timeZone !== undefined) fields.timeZone = timeZone;
			expect(await submit(token, fields)).toMatchObject({ redirect: '/welcome' });
			expect(await userRow(email)).toMatchObject([{ time_zone: 'UTC' }]);
		});

		it.each([
			['no name', {}, 'missing'],
			['an empty name', { name: '   ' }, 'missing'],
			['a name that is too long', { name: 'a'.repeat(61) }, 'too_long'],
			['a name with a line break', { name: 'Ada\nLovelace' }, 'invalid_characters']
		])('asks again for %s and leaves the invitation as it was', async (_, fields, nameProblem) => {
			const { email, token } = await invite();
			const outcome = await submit(token, fields);
			expect(outcome).toMatchObject({
				status: 400,
				data: { problem: 'invalid_name', nameProblem }
			});
			expect(await userRow(email)).toEqual([]);
			expect(await loadInvitation(deps, eventFor(token).event)).toMatchObject({ state: 'valid' });
		});

		it('gives back what was typed, cut to a size that cannot grow', async () => {
			const { token } = await invite();
			const outcome = await submit(token, { name: 'x'.repeat(5000) });
			const data = outcome.data as { name: string };
			expect(data.name).toHaveLength(200);
		});

		it('creates one account when the form is sent twice at once', async () => {
			const { email, token } = await invite();
			const outcomes = await Promise.all([
				submit(token, { name: 'Ada' }),
				submit(token, { name: 'Ada' })
			]);
			expect(outcomes.filter((outcome) => 'redirect' in outcome)).toHaveLength(1);
			expect(outcomes.filter((outcome) => !('redirect' in outcome))).toEqual([
				{ status: 410, data: { problem: 'invalid' } }
			]);
			expect(await userRow(email)).toHaveLength(1);
		});

		it('says the same for a link that is used, withdrawn, unknown or too long to be one', async () => {
			const used = await invite();
			await submit(used.token, { name: 'Ada' });
			const withdrawn = await invite();
			await revokeInvitation(t.database.db, withdrawn.id, { id: inviter.id }, new Date());

			for (const token of [used.token, withdrawn.token, 'never-issued', 'x'.repeat(300)]) {
				expect(await submit(token, { name: 'Ada' })).toEqual({
					status: 410,
					data: { problem: 'invalid' }
				});
			}
		});

		it('says expired for an invitation that ran out, and creates nothing', async () => {
			const { email, token, id } = await invite();
			await t.database.pool.query(
				"update invitation set expires_at = now() - interval '1 minute' where id = $1",
				[id]
			);
			expect(await submit(token, { name: 'Ada' })).toEqual({
				status: 410,
				data: { problem: 'expired' }
			});
			expect(await userRow(email)).toEqual([]);
		});

		it('says that an account exists for an address that got one in the meantime', async () => {
			const { email, token } = await invite();
			await t.database.pool.query(
				'insert into "user" (name, email, email_verified) values ($1, $2, true)',
				['Someone', email]
			);
			expect(await submit(token, { name: 'Ada' })).toEqual({
				status: 409,
				data: { problem: 'account_exists' }
			});
		});

		it('does not use the invitation up for someone who is signed in', async () => {
			const { email, token } = await invite();

			const outcome = await submit(token, { name: 'Ada' }, sessionUser(inviter));

			expect(outcome).toEqual({ redirect: `/invite/${token}`, status: 303 });
			expect(await userRow(email)).toEqual([]);
			expect(await loadInvitation(deps, eventFor(token).event)).toMatchObject({ state: 'valid' });
		});

		it('says that it failed when the account could not be made, keeps the name, and logs nothing that names the link', async () => {
			const { token } = await invite();
			const log = vi.spyOn(console, 'error').mockImplementation(() => {});
			const broken: InviteDeps = {
				...deps,
				accept: () => Promise.reject(new Error(`could not accept ${token}`))
			};

			const outcome = await outcomeOf(() =>
				acceptAction(broken, eventFor(token, { fields: { name: ' Ada ' } }).event)
			);

			expect(outcome).toEqual({ status: 500, data: { problem: 'failed', name: 'Ada' } });
			expect(log).toHaveBeenCalledOnce();
			expect(JSON.stringify(log.mock.calls)).not.toContain(token);
		});

		it('keeps the name out of the audit entry', async () => {
			const { email, token } = await invite();
			await submit(token, { name: 'Ada Unmistakable' });
			const { rows } = await t.database.pool.query(
				`select detail from audit_log where action = 'invitation.accept'
				 and actor_id = (select id from "user" where email = $1)`,
				[email]
			);
			expect(rows).toHaveLength(1);
			expect(JSON.stringify(rows)).not.toContain('Unmistakable');
		});
	});
});
