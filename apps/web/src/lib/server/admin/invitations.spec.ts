import { isHttpError, isRedirect } from '@sveltejs/kit';
import { findInvitationByToken } from '@teach/db';
import type { MailMessage, MessageData } from '@teach/mail';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
	createPerson,
	createTestAuth,
	uniqueEmail,
	type TestAuth,
	type TestPerson
} from '../auth/testing.ts';
import type { SessionUser } from '../auth/types.ts';
import {
	inviteAction,
	loadInvitations,
	resendAction,
	revokeAction,
	type AdminEvent,
	type InvitationDeps
} from './invitations.ts';

const origin = 'https://teach.example.org';
const DAY = 24 * 60 * 60 * 1000;

describe('the invitations of the admin', () => {
	let t: TestAuth;
	let adminPerson: TestPerson;
	let memberPerson: TestPerson;
	let admin: SessionUser;
	let member: SessionUser;
	let deps: InvitationDeps;

	const sessionUser = (person: TestPerson, role: 'admin' | 'member', name = ''): SessionUser => ({
		id: person.id,
		email: person.email,
		name,
		role,
		locale: 'de',
		timeZone: 'Europe/Berlin'
	});

	beforeAll(async () => {
		t = await createTestAuth();
		adminPerson = await createPerson(t, { role: 'admin' });
		memberPerson = await createPerson(t);
		admin = sessionUser(adminPerson, 'admin', 'Ada Admin');
		member = sessionUser(memberPerson, 'member', 'Mia Member');
		deps = {
			db: t.database.db,
			mailer: t.mailer,
			origin,
			actorOf: (event) => t.auditor.actorOf(event)
		};
	});
	afterAll(() => t.cleanup());
	afterEach(() => vi.restoreAllMocks());

	/** A request as the route receives it: a person or nobody, and the fields of a form. */
	function eventFor(
		user: SessionUser | null,
		fields?: Record<string, string>,
		search = ''
	): AdminEvent {
		return {
			locals: { theme: 'system', user, session: null },
			url: new URL(`http://localhost/admin/invitations${search}`),
			request: new Request(`http://localhost/admin/invitations${search}`, {
				method: fields === undefined ? 'GET' : 'POST',
				body: fields === undefined ? undefined : new URLSearchParams(fields)
			}),
			isDataRequest: false,
			getClientAddress: () => '10.20.30.40'
		};
	}

	/** What a call throws: a redirect or an HTTP error. */
	async function thrownBy(run: () => Promise<unknown>): Promise<unknown> {
		try {
			await run();
		} catch (thrown) {
			return thrown;
		}
		throw new Error('expected the call to be refused');
	}

	const rowsOf = async (email: string) =>
		(
			await t.database.pool.query<{
				id: string;
				role: string;
				invited_by: string | null;
				revoked_at: Date | null;
				accepted_at: Date | null;
				expires_at: Date;
			}>(
				'select id, role, invited_by, revoked_at, accepted_at, expires_at from invitation where email = $1 order by id',
				[email]
			)
		).rows;

	/** The name on the account, which the table shows. Accounts that are made by an invitation have none. */
	const setName = (person: TestPerson, name: string) =>
		t.database.pool.query('update "user" set name = $1 where id = $2', [name, person.id]);

	const auditOf = async (entityId: string) =>
		(
			await t.database.pool.query<{
				action: string;
				actor_id: string | null;
				ip_hash: string | null;
				detail: Record<string, unknown>;
			}>(
				'select action, actor_id, ip_hash, detail from audit_log where entity_id = $1 order by id',
				[entityId]
			)
		).rows;

	const linkOf = (message: MailMessage | undefined) =>
		(message?.data as MessageData['invitation']).link;
	const tokenOf = (message: MailMessage | undefined) =>
		linkOf(message).slice(`${origin}/invite/`.length);

	/** Invites through the action and returns the address with the mail that went out. */
	async function invite(email = uniqueEmail('invitee'), locale = 'en') {
		const before = t.mailer.sent.length;
		const result = await inviteAction(deps, eventFor(admin, { email, role: 'member', locale }));
		expect(result).toMatchObject({ done: true });
		const message = t.mailer.sent[before];
		return { email, message, token: tokenOf(message), id: (await rowsOf(email))[0]?.id ?? '' };
	}

	describe('who may use it', () => {
		const actions = {
			create: (user: SessionUser | null) =>
				inviteAction(
					deps,
					eventFor(user, { email: uniqueEmail('blocked'), role: 'member', locale: 'de' })
				),
			resend: (user: SessionUser | null, id: string) =>
				resendAction(deps, eventFor(user, { id, locale: 'de' })),
			revoke: (user: SessionUser | null, id: string) => revokeAction(deps, eventFor(user, { id }))
		};

		it.each(['create', 'resend', 'revoke'] as const)(
			'sends nobody who is not signed in past the %s action',
			async (name) => {
				const { id, email } = await invite();
				const mails = t.mailer.sent.length;
				const entries = (await auditOf(id)).length;

				const thrown = await thrownBy(() => actions[name](null, id));

				expect(isRedirect(thrown) && thrown.location).toBe('/sign-in');
				// Nothing was done: no mail, no change, no audit entry.
				expect(t.mailer.sent).toHaveLength(mails);
				expect(await auditOf(id)).toHaveLength(entries);
				expect((await rowsOf(email))[0]?.revoked_at).toBeNull();
			}
		);

		it.each(['create', 'resend', 'revoke'] as const)(
			'refuses a member the %s action with 403 and changes nothing',
			async (name) => {
				const { id, email, token } = await invite();
				const mails = t.mailer.sent.length;
				const entries = (await auditOf(id)).length;

				const thrown = await thrownBy(() => actions[name](member, id));

				expect(isHttpError(thrown) && thrown.status).toBe(403);
				expect(t.mailer.sent).toHaveLength(mails);
				expect(await auditOf(id)).toHaveLength(entries);
				expect((await rowsOf(email))[0]?.revoked_at).toBeNull();
				// The link of the invitation still works.
				expect((await findInvitationByToken(t.database.db, token, new Date()))?.status).toBe(
					'pending'
				);
			}
		);

		it('refuses a member the table, and sends nobody who is not signed in away to sign in', async () => {
			const asMember = await thrownBy(() => loadInvitations(deps, eventFor(member)));
			expect(isHttpError(asMember) && asMember.status).toBe(403);
			const asNobody = await thrownBy(() => loadInvitations(deps, eventFor(null)));
			expect(isRedirect(asNobody)).toBe(true);
		});

		it('lets an admin use all of them', async () => {
			const { id } = await invite();
			expect(await loadInvitations(deps, eventFor(admin))).toMatchObject({
				invitations: expect.any(Array) as unknown
			});
			expect(await actions.resend(admin, id)).toMatchObject({ done: true });
			expect(await actions.revoke(admin, id)).toMatchObject({ done: true });
			expect(await actions.create(admin)).toMatchObject({ done: true });
		});
	});

	describe('creating an invitation', () => {
		it('mails a link to the address in the language chosen, from the admin by name', async () => {
			const email = uniqueEmail('new');
			const before = t.mailer.sent.length;
			const result = await inviteAction(
				deps,
				eventFor(admin, { email, role: 'admin', locale: 'en' })
			);

			expect(result).toEqual({ form: 'create', done: true, email });
			expect(t.mailer.sent).toHaveLength(before + 1);
			const message = t.mailer.sent[before];
			expect(message).toMatchObject({
				to: email,
				kind: 'invitation',
				locale: 'en',
				data: { inviterName: 'Ada Admin', timeZone: 'Europe/Berlin' }
			});
			expect(linkOf(message)).toMatch(new RegExp(`^${origin}/invite/[A-Za-z0-9_-]{43}$`));

			const data = message?.data as MessageData['invitation'];
			const [row] = await rowsOf(email);
			expect(row).toMatchObject({ role: 'admin', invited_by: admin.id });
			const sevenDays = data.expiresAt.getTime() - Date.now();
			expect(Math.abs(sevenDays - 7 * DAY)).toBeLessThan(60_000);
			// The link in the mail is the one that works.
			expect(
				(await findInvitationByToken(t.database.db, tokenOf(message), new Date()))?.status
			).toBe('pending');
		});

		it('writes the audit entry with the admin and a hash of their address', async () => {
			const { id, token } = await invite();
			const [entry, ...others] = await auditOf(id);
			expect(others).toEqual([]);
			expect(entry).toMatchObject({ action: 'invitation.create', actor_id: admin.id });
			expect(entry?.ip_hash).toMatch(/^[0-9a-f]{64}$/);
			// Not the address itself.
			expect(JSON.stringify(entry)).not.toContain('10.20.30.40');
			expect(JSON.stringify(entry)).not.toContain(token);
		});

		it('keeps the token out of what the page gets, whatever the outcome', async () => {
			const email = uniqueEmail('quiet');
			const result = await inviteAction(
				deps,
				eventFor(admin, { email, role: 'member', locale: 'de' })
			);
			const token = tokenOf(t.mailer.sent.at(-1));

			expect(JSON.stringify(result)).not.toContain(token);
			const table = await loadInvitations(deps, eventFor(admin));
			expect(JSON.stringify(table)).not.toContain(token);
			const stored = await t.database.pool.query('select * from invitation where email = $1', [
				email
			]);
			expect(JSON.stringify(stored.rows)).not.toContain(token);
			const everything = await t.database.pool.query('select detail from audit_log');
			expect(JSON.stringify(everything.rows)).not.toContain(token);
		});

		it('normalises the address', async () => {
			const email = uniqueEmail('Mixed').toLowerCase();
			await inviteAction(
				deps,
				eventFor(admin, { email: `  ${email.toUpperCase()} `, role: 'member', locale: 'de' })
			);
			expect(await rowsOf(email)).toHaveLength(1);
			expect(t.mailer.sent.at(-1)?.to).toBe(email);
		});

		it('names no inviter when the admin has no name yet', async () => {
			const nameless = { ...admin, name: '  ' };
			await inviteAction(
				deps,
				eventFor(nameless, { email: uniqueEmail('anon'), role: 'member', locale: 'de' })
			);
			expect(t.mailer.sent.at(-1)?.data).toMatchObject({ inviterName: null });
		});

		it('replaces an open invitation of the address, and the old link stops working', async () => {
			const first = await invite();
			const second = await inviteAction(
				deps,
				eventFor(admin, { email: first.email, role: 'member', locale: 'de' })
			);
			expect(second).toMatchObject({ done: true });
			const newToken = tokenOf(t.mailer.sent.at(-1));

			expect((await findInvitationByToken(t.database.db, first.token, new Date()))?.status).toBe(
				'revoked'
			);
			expect((await findInvitationByToken(t.database.db, newToken, new Date()))?.status).toBe(
				'pending'
			);
		});

		it('refuses an address that has an account, in words a person can read', async () => {
			const before = t.mailer.sent.length;
			const result = await inviteAction(
				deps,
				eventFor(admin, { email: memberPerson.email, role: 'member', locale: 'de' })
			);

			expect(result).toMatchObject({
				status: 409,
				data: { form: 'create', problem: 'account_exists', email: memberPerson.email }
			});
			expect(t.mailer.sent).toHaveLength(before);
			expect(await rowsOf(memberPerson.email)).toHaveLength(1);
		});

		it.each([
			[
				'an address that is not one',
				{ email: 'nobody', role: 'member', locale: 'de' },
				'invalid_email'
			],
			['no address', { email: '  ', role: 'member', locale: 'de' }, 'invalid_form'],
			['an unknown role', { email: 'a@example.org', role: 'owner', locale: 'de' }, 'invalid_form'],
			[
				'an unknown language',
				{ email: 'a@example.org', role: 'member', locale: 'fr' },
				'invalid_form'
			],
			['no role', { email: 'a@example.org', locale: 'de' }, 'invalid_form']
		])('refuses %s and sends nothing', async (_, fields, problem) => {
			const before = t.mailer.sent.length;
			const result = await inviteAction(deps, eventFor(admin, fields));
			expect(result).toMatchObject({ status: 400, data: { form: 'create', problem } });
			expect(t.mailer.sent).toHaveLength(before);
		});

		it('hands back what was typed, so that a form can be filled in again', async () => {
			const result = await inviteAction(
				deps,
				eventFor(admin, { email: 'nobody', role: 'admin', locale: 'en' })
			);
			expect(result).toMatchObject({
				data: { values: { email: 'nobody', role: 'admin', locale: 'en' } }
			});
		});

		describe('when the mail server refuses the message', () => {
			it('withdraws the invitation and says so, and keeps the address and the token out of the log', async () => {
				const email = uniqueEmail('refused');
				const log = vi.spyOn(console, 'error').mockImplementation(() => {});
				t.mailer.failNext(new Error(`550 mailbox ${email} unavailable`));

				const result = await inviteAction(
					deps,
					eventFor(admin, { email, role: 'member', locale: 'de' })
				);

				expect(result).toMatchObject({
					status: 502,
					data: { form: 'create', problem: 'mail_failed', email }
				});
				const [row, ...others] = await rowsOf(email);
				expect(others).toEqual([]);
				expect(row?.revoked_at).not.toBeNull();
				expect(await auditOf(row?.id ?? '')).toMatchObject([
					{ action: 'invitation.create', actor_id: admin.id },
					{ action: 'invitation.revoke', actor_id: admin.id }
				]);

				const logged = JSON.stringify(log.mock.calls);
				expect(logged).toContain('invitation_mail_failed');
				expect(logged).not.toContain(email);
				expect(logged).not.toMatch(/[A-Za-z0-9_-]{43}/);
			});
		});
	});

	describe('sending an invitation again', () => {
		it('mails a new link, kills the old one and gives a new week', async () => {
			const first = await invite();
			const firstExpiry = (await rowsOf(first.email))[0]?.expires_at ?? new Date(0);
			const before = t.mailer.sent.length;

			const result = await resendAction(deps, eventFor(admin, { id: first.id, locale: 'en' }));

			expect(result).toEqual({ form: 'resend', done: true, email: first.email });
			expect(t.mailer.sent).toHaveLength(before + 1);
			const message = t.mailer.sent[before];
			expect(message).toMatchObject({
				to: first.email,
				kind: 'invitation',
				locale: 'en',
				data: { inviterName: 'Ada Admin' }
			});
			const newToken = tokenOf(message);
			expect(newToken).not.toBe(first.token);

			// At the database: the first link finds nothing, the new one finds the invitation.
			expect(await findInvitationByToken(t.database.db, first.token, new Date())).toBeUndefined();
			expect((await findInvitationByToken(t.database.db, newToken, new Date()))?.status).toBe(
				'pending'
			);
			const [after] = await rowsOf(first.email);
			expect(after?.expires_at.getTime()).toBeGreaterThanOrEqual(firstExpiry.getTime());
			expect(JSON.stringify(result)).not.toContain(newToken);
		});

		it('writes the audit entry', async () => {
			const { id } = await invite();
			await resendAction(deps, eventFor(admin, { id, locale: 'de' }));
			expect((await auditOf(id)).map((entry) => entry.action)).toEqual([
				'invitation.create',
				'invitation.resend'
			]);
			const resend = (await auditOf(id))[1];
			expect(resend).toMatchObject({ actor_id: admin.id });
			expect(resend?.ip_hash).toMatch(/^[0-9a-f]{64}$/);
		});

		it.each([
			[
				'one that was revoked',
				async (id: string) => revokeAction(deps, eventFor(admin, { id })),
				'revoked'
			],
			[
				'one that was accepted',
				async (id: string) => {
					const row = (
						await t.database.pool.query<{ email: string }>(
							'select email from invitation where id = $1',
							[id]
						)
					).rows[0];
					// An account for the address, as accepting the link makes it.
					await t.database.pool.query(
						`insert into "user" (name, email, email_verified, role) values ('', $1, true, 'member')`,
						[row?.email]
					);
					await t.database.pool.query('update invitation set accepted_at = now() where id = $1', [
						id
					]);
				},
				'accepted'
			]
		])('refuses %s', async (_, prepare, problem) => {
			const { id } = await invite();
			await prepare(id);
			const before = t.mailer.sent.length;

			const result = await resendAction(deps, eventFor(admin, { id, locale: 'de' }));

			expect(result).toMatchObject({ status: 409, data: { form: 'resend', problem } });
			expect(t.mailer.sent).toHaveLength(before);
		});

		it('revives an invitation that expired', async () => {
			const { id, token } = await invite();
			await t.database.pool.query(
				`update invitation set expires_at = now() - interval '1 day' where id = $1`,
				[id]
			);
			expect((await findInvitationByToken(t.database.db, token, new Date()))?.status).toBe(
				'expired'
			);

			const result = await resendAction(deps, eventFor(admin, { id, locale: 'de' }));

			expect(result).toMatchObject({ done: true });
			expect(
				(await findInvitationByToken(t.database.db, tokenOf(t.mailer.sent.at(-1)), new Date()))
					?.status
			).toBe('pending');
		});

		it('refuses an invitation that does not exist and an identifier that is none', async () => {
			const unknown = await resendAction(
				deps,
				eventFor(admin, { id: '019a0000-0000-7000-8000-000000000000', locale: 'de' })
			);
			expect(unknown).toMatchObject({ status: 404, data: { problem: 'not_found' } });
			const odd = await resendAction(deps, eventFor(admin, { id: "x'; --", locale: 'de' }));
			expect(odd).toMatchObject({ status: 400, data: { problem: 'invalid_form' } });
			const noLanguage = await resendAction(
				deps,
				eventFor(admin, { id: '019a0000-0000-7000-8000-000000000000' })
			);
			expect(noLanguage).toMatchObject({ status: 400, data: { problem: 'invalid_form' } });
		});

		it('withdraws the invitation when the mail server refuses, and says so', async () => {
			const { id, email } = await invite();
			vi.spyOn(console, 'error').mockImplementation(() => {});
			t.mailer.failNext(new Error('connection lost'));

			const result = await resendAction(deps, eventFor(admin, { id, locale: 'de' }));

			expect(result).toMatchObject({
				status: 502,
				data: { form: 'resend', problem: 'mail_failed', email }
			});
			expect((await rowsOf(email))[0]?.revoked_at).not.toBeNull();
			expect((await auditOf(id)).map((entry) => entry.action)).toEqual([
				'invitation.create',
				'invitation.resend',
				'invitation.revoke'
			]);
		});
	});

	describe('revoking an invitation', () => {
		it('ends the link, sends no mail and writes the audit entry', async () => {
			const { id, email, token } = await invite();
			const mails = t.mailer.sent.length;

			const result = await revokeAction(deps, eventFor(admin, { id }));

			expect(result).toEqual({ form: 'revoke', done: true, email });
			expect(t.mailer.sent).toHaveLength(mails);
			expect((await findInvitationByToken(t.database.db, token, new Date()))?.status).toBe(
				'revoked'
			);
			const revoke = (await auditOf(id)).at(-1);
			expect(revoke).toMatchObject({ action: 'invitation.revoke', actor_id: admin.id });
			expect(revoke?.ip_hash).toMatch(/^[0-9a-f]{64}$/);
		});

		it('changes nothing the second time', async () => {
			const { id } = await invite();
			await revokeAction(deps, eventFor(admin, { id }));
			const entries = (await auditOf(id)).length;

			expect(await revokeAction(deps, eventFor(admin, { id }))).toMatchObject({ done: true });
			expect(await auditOf(id)).toHaveLength(entries);
		});

		it('refuses an invitation that was accepted, one that does not exist and an identifier that is none', async () => {
			const { id } = await invite();
			await t.database.pool.query('update invitation set accepted_at = now() where id = $1', [id]);
			expect(await revokeAction(deps, eventFor(admin, { id }))).toMatchObject({
				status: 409,
				data: { problem: 'accepted' }
			});
			expect(
				await revokeAction(deps, eventFor(admin, { id: '019a0000-0000-7000-8000-000000000000' }))
			).toMatchObject({ status: 404, data: { problem: 'not_found' } });
			expect(await revokeAction(deps, eventFor(admin, { id: 'nope' }))).toMatchObject({
				status: 400,
				data: { problem: 'invalid_form' }
			});
		});
	});

	describe('the table', () => {
		it('lists the invitations with their state and who sent them, newest first', async () => {
			const first = await invite(uniqueEmail('zz-list'));
			const second = await invite(uniqueEmail('zz-list'));
			await revokeAction(deps, eventFor(admin, { id: first.id }));

			await setName(adminPerson, 'Ada Admin');
			const table = await loadInvitations(deps, eventFor(admin, undefined, '?q=zz-list'));
			await setName(adminPerson, '');

			expect(table.invitations.map((row) => [row.email, row.status])).toEqual([
				[second.email, 'pending'],
				[first.email, 'revoked']
			]);
			expect(table.invitations[0]).toMatchObject({
				role: 'member',
				invitedBy: 'Ada Admin'
			});
			expect(table).toMatchObject({
				defaultLocale: 'de',
				timeZone: 'Europe/Berlin',
				table: { q: 'zz-list', total: 2, page: 1, filters: { state: '', role: '' } },
				failed: false
			});
		});

		it('filters by state and by address from the address bar', async () => {
			const open = await invite(uniqueEmail('zz-filter'));
			const closed = await invite(uniqueEmail('zz-filter'));
			await revokeAction(deps, eventFor(admin, { id: closed.id }));

			const revoked = await loadInvitations(
				deps,
				eventFor(admin, undefined, '?state=revoked&q=zz-filter')
			);
			expect(revoked.invitations.map((row) => row.email)).toEqual([closed.email]);
			expect(revoked.table.filters.state).toBe('revoked');

			const pending = await loadInvitations(
				deps,
				eventFor(admin, undefined, '?state=pending&q=ZZ-FILTER')
			);
			expect(pending.invitations.map((row) => row.email)).toEqual([open.email]);
		});

		it('ignores a state, a page and an order that are not valid', async () => {
			const table = await loadInvitations(
				deps,
				eventFor(
					admin,
					undefined,
					"?state=drop%20table&page=1'%3B--&sort=password%3Bdrop&role=root"
				)
			);
			expect(table.table).toMatchObject({
				page: 1,
				sort: '-createdAt',
				filters: { state: '', role: '' }
			});
		});

		it('names the person who sent an invitation by their address while they have no name', async () => {
			const email = uniqueEmail('zz-anon');
			await inviteAction(
				deps,
				eventFor({ ...admin, name: '' }, { email, role: 'member', locale: 'de' })
			);
			const table = await loadInvitations(deps, eventFor(admin, undefined, '?q=zz-anon'));
			// The name is read from the account, which has none: the address stands in.
			expect(table.invitations[0]?.invitedBy).toBe(adminPerson.email);
		});

		it('pages by number and orders by a column', async () => {
			const tag = `zz-page-${Date.now().toString(36)}`;
			for (let index = 0; index < 27; index += 1) await invite(`${tag}-${index}@example.org`);

			const first = await loadInvitations(deps, eventFor(admin, undefined, `?q=${tag}`));
			expect(first.invitations).toHaveLength(25);
			expect(first.table).toMatchObject({ total: 27, page: 1, pageSize: 25 });

			const second = await loadInvitations(deps, eventFor(admin, undefined, `?q=${tag}&page=2`));
			expect(second.invitations).toHaveLength(2);
			expect(second.table.page).toBe(2);

			const byAddress = await loadInvitations(
				deps,
				eventFor(admin, undefined, `?q=${tag}&sort=email&size=10`)
			);
			expect(byAddress.invitations).toHaveLength(10);
			expect(byAddress.invitations[0]?.email).toBe(`${tag}-0@example.org`);
		});
	});
});
