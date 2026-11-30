import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { findInvitationByToken, findUserById, schema } from '@teach/db';
import { extractLink, waitForMessage } from '@teach/mail/testing';
import type { Mailer } from '@teach/mail';
import { createHarness, testOrigin, uniqueEmail, type Harness } from './testing';

interface AuditRow {
	action: string;
	actor_id: string | null;
	entity_type: string | null;
	entity_id: string | null;
	detail: Record<string, unknown>;
	ip_hash: string | null;
}

async function auditRows(h: Harness, like: string): Promise<AuditRow[]> {
	const { rows } = await h.database.pool.query<AuditRow>(
		'select action, actor_id, entity_type, entity_id, detail, ip_hash from audit_log where action like $1 order by id',
		[like]
	);
	return rows;
}

/** Every audit entry, as one text: what a secret would have to hide in. */
async function wholeAuditLog(h: Harness): Promise<string> {
	const { rows } = await h.database.pool.query('select * from audit_log');
	return JSON.stringify(rows);
}

const tokenOf = (link: string) => link.slice(link.lastIndexOf('/') + 1);
const soon = () => new Date(Date.now() - 2_000);

describe('teach admin invite', () => {
	let h: Harness;

	beforeAll(async () => {
		h = await createHarness();
	});
	afterAll(() => h.cleanup());

	const pendingFor = async (email: string) =>
		(
			await h.database.pool.query<{ id: string }>(
				'select id from invitation where email = $1 and accepted_at is null and revoked_at is null',
				[email]
			)
		).rows;

	it('mails an admin invitation in German, with the real mailer, and audits it without the token', async () => {
		const email = uniqueEmail('first.admin');
		const since = soon();

		const { status, out, err } = await h.run(['admin', 'invite', email, '--yes']);

		expect(err).toContain('This will:');
		expect(status).toBe(0);
		expect(out).toMatch(
			new RegExp(
				`^Invitation mailed to ${email.replace(/\./g, '\\.')}\\. The link is valid until \\d{4}-`
			)
		);

		const message = await waitForMessage(email, { since });
		expect(message.subject).toBe('Einladung zu teach');
		expect(message.locale).toBe('de');
		const link = extractLink(message, { startsWith: `${testOrigin}/invite/` });
		const token = tokenOf(link);

		const found = await findInvitationByToken(h.db, token, new Date());
		expect(found).toMatchObject({ email, role: 'admin', status: 'pending', invitedBy: null });
		const days = ((found?.expiresAt.getTime() ?? 0) - Date.now()) / 86_400_000;
		expect(days).toBeGreaterThan(6.9);
		expect(days).toBeLessThanOrEqual(7);

		const [entry, ...others] = await auditRows(h, 'cli.admin.invite');
		expect(others).toEqual([]);
		expect(entry).toMatchObject({
			actor_id: null,
			entity_type: 'invitation',
			entity_id: found?.id,
			ip_hash: null,
			detail: {
				via: 'cli',
				operator: 'test-operator',
				role: 'admin',
				locale: 'de',
				delivery: 'mail',
				replaced_pending: false
			}
		});

		// The token is a secret: it is in the mail and nowhere else.
		expect(await wholeAuditLog(h)).not.toContain(token);
		expect(out + err).not.toContain(token);
	});

	it('mails it in English when asked to', async () => {
		const email = uniqueEmail('english.admin');
		const since = soon();
		const { status } = await h.run(['admin', 'invite', email, '--locale', 'en', '--yes']);
		expect(status).toBe(0);
		const message = await waitForMessage(email, { since });
		expect(message.subject).toBe('Invitation to teach');
		expect(message.locale).toBe('en');
	});

	it('revokes the invitation that is pending for the address, so that only the new link works', async () => {
		const email = uniqueEmail('reissued');
		const first = await h.run(['admin', 'invite', email, '--print-link', '--yes']);
		const firstToken = tokenOf(first.out.trim());

		const second = await h.run(['admin', 'invite', email, '--print-link', '--yes']);
		const secondToken = tokenOf(second.out.trim());

		expect(second.err).toContain(`revoke the invitation that is pending for ${email}`);
		expect((await findInvitationByToken(h.db, firstToken, new Date()))?.status).toBe('revoked');
		expect((await findInvitationByToken(h.db, secondToken, new Date()))?.status).toBe('pending');
		expect(await pendingFor(email)).toHaveLength(1);

		const entries = (await auditRows(h, 'cli.admin.invite')).filter(
			(row) => row.detail.replaced_pending !== undefined
		);
		expect(entries.map((row) => row.detail.replaced_pending).slice(-2)).toEqual([false, true]);
		const revoked = await auditRows(h, 'invitation.revoke');
		expect(revoked.some((row) => row.detail.reason === 'superseded')).toBe(true);
	});

	it('prints the link and does not mail it with --print-link, and warns that it is a secret', async () => {
		const email = uniqueEmail('printed');
		const refusing: Mailer = {
			send: () => Promise.reject(new Error('the mailer must not be used')),
			verify: () => Promise.reject(new Error('the mailer must not be used')),
			close: () => {}
		};
		const since = soon();

		const { status, out, err } = await h.run(['admin', 'invite', email, '--print-link', '--yes'], {
			services: { mailer: () => refusing },
			// The mail settings are not needed when nothing is mailed.
			env: {
				SMTP_HOST: undefined,
				SMTP_PORT: undefined,
				SMTP_SECURE: undefined,
				MAIL_FROM: undefined
			}
		});

		expect(status).toBe(0);
		expect(out).toMatch(new RegExp(`^${testOrigin}/invite/[A-Za-z0-9_-]{43}\\n$`));
		expect(err).toContain('Warning: the link is a secret.');
		expect(err).not.toContain(tokenOf(out.trim()));
		await expect(waitForMessage(email, { since, timeoutMs: 1_000 })).rejects.toThrow(/No message/);

		const token = tokenOf(out.trim());
		const found = await findInvitationByToken(h.db, token, new Date());
		expect(found?.status).toBe('pending');
		const entries = (await auditRows(h, 'cli.admin.invite')).filter(
			(row) => row.entity_id === found?.id
		);
		expect(entries).toHaveLength(1);
		expect(entries[0]?.detail.delivery).toBe('link_printed');
		expect(await wholeAuditLog(h)).not.toContain(token);
	});

	it('needs the mail settings unless the link is printed, and names the one that is missing', async () => {
		const { status, err } = await h.run(['admin', 'invite', uniqueEmail(), '--yes'], {
			env: { SMTP_HOST: undefined }
		});
		expect(status).toBe(1);
		expect(err).toContain('SMTP_HOST');
		expect(err).not.toContain('SMTP_PORT');
	});

	it('refuses an address that has an account, says what to do, and creates nothing', async () => {
		const person = await h.person({ role: 'member' });
		const before = (
			await h.database.pool.query<{ count: string }>('select count(*) from invitation')
		).rows[0];
		const since = soon();

		const { status, out, err } = await h.run(['admin', 'invite', person.email, '--yes']);

		expect(status).toBe(1);
		expect(out).toBe('');
		expect(err).toContain(`teach admin promote ${person.email}`);
		expect(
			(await h.database.pool.query<{ count: string }>('select count(*) from invitation')).rows[0]
		).toEqual(before);
		await expect(
			waitForMessage(person.email, { since, subject: /Einladung/, timeoutMs: 800 })
		).rejects.toThrow(/No message/);
	});

	it('withdraws the invitation when the mail server refuses the message, and audits the attempt', async () => {
		const email = uniqueEmail('refused');
		const refusing: Mailer = {
			send: () =>
				Promise.reject(
					Object.assign(new Error(`550 no such mailbox for ${email}`), { code: 'EENVELOPE' })
				),
			verify: () => Promise.resolve(),
			close: () => {}
		};

		const { status, out, err } = await h.run(['admin', 'invite', email, '--yes'], {
			services: { mailer: () => refusing }
		});

		expect(status).toBe(1);
		expect(out).toBe('');
		expect(err).toContain('The mail server did not take the message');
		expect(err).toContain('The invitation was withdrawn');
		expect(await pendingFor(email)).toEqual([]);
		const entry = (await auditRows(h, 'cli.admin.invite')).find(
			(row) => row.detail.delivery === 'mail_failed'
		);
		expect(entry).toMatchObject({
			actor_id: null,
			detail: { via: 'cli', operator: 'test-operator' }
		});
	});

	it('refuses without --yes when there is no terminal, and changes nothing', async () => {
		const email = uniqueEmail('unconfirmed');
		const { status, err, asked } = await h.run(['admin', 'invite', email, '--print-link']);
		expect(status).toBe(1);
		expect(err).toContain('This will:');
		expect(err).toContain('no terminal to confirm on');
		expect(asked).toEqual([]);
		expect(await pendingFor(email)).toEqual([]);
	});

	it('asks on a terminal, and goes on only for yes', async () => {
		const email = uniqueEmail('asked');
		const no = await h.run(['admin', 'invite', email, '--print-link'], {
			interactive: true,
			answers: ['n']
		});
		expect(no.status).toBe(1);
		expect(no.asked).toEqual(['Continue? [y/N] ']);
		expect(await pendingFor(email)).toEqual([]);

		const yes = await h.run(['admin', 'invite', email, '--print-link'], {
			interactive: true,
			answers: ['y']
		});
		expect(yes.status).toBe(0);
		expect(await pendingFor(email)).toHaveLength(1);
	});

	it('is a usage error for an address that is not one, a language that does not exist, or no address', async () => {
		for (const argv of [
			['admin', 'invite', 'not-an-address', '--yes'],
			['admin', 'invite', uniqueEmail(), '--locale', 'fr', '--yes'],
			['admin', 'invite', '--yes']
		]) {
			const { status, out } = await h.run(argv);
			expect(status, argv.join(' ')).toBe(2);
			expect(out).toBe('');
		}
	});
});

describe('teach admin promote and demote', () => {
	let h: Harness;

	beforeAll(async () => {
		h = await createHarness();
	});
	afterAll(() => h.cleanup());

	const roleOf = async (id: string) => (await findUserById(h.db, id))?.role;

	it('promotes a member and ends every session of that person and no other', async () => {
		const person = await h.person({ name: 'Promoted' });
		const other = await h.person({ name: 'Bystander' });
		const mine = [await h.probe.signIn(person.id), await h.probe.signIn(person.id)];
		const theirs = await h.probe.signIn(other.id);
		expect(await Promise.all(mine.map((token) => h.probe.authenticates(token)))).toEqual([
			true,
			true
		]);

		const { status, out, err } = await h.run(['admin', 'promote', person.email, '--yes']);

		expect(status).toBe(0);
		expect(err).toContain('end every session of that person (2 live now)');
		expect(out).toBe(`${person.email} is now an admin. Ended 2 sessions.\n`);
		expect(await roleOf(person.id)).toBe('admin');
		expect(await Promise.all(mine.map((token) => h.probe.authenticates(token)))).toEqual([
			false,
			false
		]);
		expect(await h.probe.authenticates(theirs)).toBe(true);
		expect(await roleOf(other.id)).toBe('member');

		const [entry, ...rest] = (await auditRows(h, 'cli.admin.%')).filter(
			(row) => row.entity_id === person.id
		);
		expect(rest).toEqual([]);
		expect(entry).toMatchObject({
			action: 'cli.admin.promote',
			actor_id: null,
			entity_type: 'user',
			ip_hash: null,
			detail: {
				via: 'cli',
				operator: 'test-operator',
				from: 'member',
				to: 'admin',
				live_sessions: 2
			}
		});
	});

	it('demotes an admin while another admin remains, and ends the sessions', async () => {
		await h.person({ role: 'admin' });
		const person = await h.person({ role: 'admin' });
		const token = await h.probe.signIn(person.id);

		const { status, out } = await h.run(['admin', 'demote', person.email, '--yes']);

		expect(status).toBe(0);
		expect(out).toBe(`${person.email} is now a member. Ended 1 session.\n`);
		expect(await roleOf(person.id)).toBe('member');
		expect(await h.probe.authenticates(token)).toBe(false);
		const entry = (await auditRows(h, 'cli.admin.demote')).find(
			(row) => row.entity_id === person.id
		);
		expect(entry?.detail).toMatchObject({ from: 'admin', to: 'member' });
	});

	it('leaves someone who has the role as they are: nothing changes, no session ends, nothing is audited', async () => {
		const person = await h.person({ role: 'admin' });
		const token = await h.probe.signIn(person.id);
		const { status, out } = await h.run(['admin', 'promote', person.email, '--yes']);
		expect(status).toBe(0);
		expect(out).toContain('is already an admin. Nothing was changed.');
		expect(await h.probe.authenticates(token)).toBe(true);
		expect(
			(await auditRows(h, 'cli.admin.%')).filter((row) => row.entity_id === person.id)
		).toEqual([]);
	});

	it('refuses to demote the last admin, with no way around it, and ends no session', async () => {
		const alone = await createHarness();
		try {
			const only = await alone.person({ role: 'admin' });
			await alone.person();
			const token = await alone.probe.signIn(only.id);

			const refused = await alone.run(['admin', 'demote', only.email, '--yes']);
			expect(refused.status).toBe(1);
			expect(refused.err).toContain('is the last admin');
			expect(refused.err).toContain('no way to override');
			expect((await findUserById(alone.db, only.id))?.role).toBe('admin');
			expect(await alone.probe.authenticates(token)).toBe(true);
			expect(await auditRows(alone, 'cli.admin.demote')).toEqual([]);

			// There is no option that turns the protection off.
			for (const option of ['--force', '--last', '--override']) {
				const { status } = await alone.run(['admin', 'demote', only.email, '--yes', option]);
				expect(status, option).toBe(2);
			}
			expect((await findUserById(alone.db, only.id))?.role).toBe('admin');
		} finally {
			await alone.cleanup();
		}
	});

	it('leaves one admin when two demote each other at the same time', async () => {
		const pair = await createHarness();
		try {
			const first = await pair.person({ role: 'admin' });
			const second = await pair.person({ role: 'admin' });
			const results = await Promise.all([
				pair.run(['admin', 'demote', first.email, '--yes']),
				pair.run(['admin', 'demote', second.email, '--yes'])
			]);
			expect(results.map((result) => result.status).sort()).toEqual([0, 1]);
			const { rows } = await pair.database.pool.query<{ count: string }>(
				'select count(*) from "user" where role = \'admin\''
			);
			expect(rows[0]?.count).toBe('1');
		} finally {
			await pair.cleanup();
		}
	});

	it('changes nothing when Redis cannot be asked, because the sessions could not be ended', async () => {
		const person = await h.person({ role: 'member' });
		const broken = {
			liveSessions: () =>
				Promise.reject(Object.assign(new Error('closed'), { code: 'ECONNREFUSED' })),
			endSessions: () => Promise.reject(new Error('closed'))
		};
		const { status, err } = await h.run(['admin', 'promote', person.email, '--yes'], {
			services: { sessions: () => broken }
		});
		expect(status).toBe(1);
		expect(err).toContain('ECONNREFUSED');
		expect(await roleOf(person.id)).toBe('member');
		expect(
			(await auditRows(h, 'cli.admin.promote')).filter((row) => row.entity_id === person.id)
		).toEqual([]);
	});

	it('says so, and says how to finish, when the role changed but the sessions could not be ended', async () => {
		const person = await h.person({ role: 'member' });
		const flaky = {
			liveSessions: () => Promise.resolve(1),
			endSessions: () => Promise.reject(new Error('lost the connection'))
		};
		const { status, err } = await h.run(['admin', 'promote', person.email, '--yes'], {
			services: { sessions: () => flaky }
		});
		expect(status).toBe(1);
		expect(err).toContain('The role was changed, but the sessions could not be ended');
		expect(err).toContain(`teach user sign-out ${person.email}`);
		expect(await roleOf(person.id)).toBe('admin');
	});

	it('refuses an unknown account, an address that is not one, and a change nobody confirmed', async () => {
		const unknown = await h.run(['admin', 'promote', uniqueEmail('nobody'), '--yes']);
		expect(unknown.status).toBe(1);
		expect(unknown.err).toContain('There is no account for');

		const invalid = await h.run(['admin', 'promote', 'nonsense', '--yes']);
		expect(invalid.status).toBe(2);

		const person = await h.person();
		const token = await h.probe.signIn(person.id);
		const unconfirmed = await h.run(['admin', 'promote', person.email]);
		expect(unconfirmed.status).toBe(1);
		expect(unconfirmed.err).toContain('no terminal to confirm on');
		expect(await roleOf(person.id)).toBe('member');
		expect(await h.probe.authenticates(token)).toBe(true);
	});

	it('writes nothing about people in the audit log but their id, and never a session token', async () => {
		const person = await h.person({ name: 'Private Name' });
		const token = await h.probe.signIn(person.id);
		await h.run(['admin', 'promote', person.email, '--yes']);
		const log = await wholeAuditLog(h);
		expect(log).not.toContain(token);
		expect(log).not.toContain(person.email);
		expect(log).not.toContain('Private Name');
		expect(schema.auditLog).toBeDefined();
	});
});
