import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInvitation, findUserByEmail } from '@teach/db';
import type { Mailer } from '@teach/mail';
import { waitForMessage } from '@teach/mail/testing';
import { createHarness, uniqueEmail, type Harness } from './testing';

interface AuditRow {
	action: string;
	actor_id: string | null;
	entity_type: string | null;
	entity_id: string | null;
	detail: Record<string, unknown>;
}

describe('teach user set-email', () => {
	let h: Harness;

	beforeAll(async () => {
		h = await createHarness();
	});
	afterAll(() => h.cleanup());

	const soon = () => new Date(Date.now() - 2_000);
	const audit = async (action: string, id: string) =>
		(
			await h.database.pool.query<AuditRow>(
				'select action, actor_id, entity_type, entity_id, detail from audit_log where action = $1 and entity_id = $2',
				[action, id]
			)
		).rows;
	const stored = async (id: string) =>
		(
			await h.database.pool.query<{ email: string; email_verified: boolean }>(
				'select email, email_verified from "user" where id = $1',
				[id]
			)
		).rows[0];

	it('changes the address, vouches for it, ends the sessions, tells both addresses in the language of the person, and audits it', async () => {
		const person = await h.person({ name: 'Lost Mailbox', locale: 'en' });
		const other = await h.person();
		await h.database.pool.query(
			'update "user" set email_verified = false, time_zone = $1 where id = $2',
			['Europe/Berlin', person.id]
		);
		const mine = [await h.probe.signIn(person.id), await h.probe.signIn(person.id)];
		const theirs = await h.probe.signIn(other.id);
		const next = uniqueEmail('new.mailbox');
		const since = soon();

		const { status, out, err } = await h.run([
			'user',
			'set-email',
			person.email,
			`  ${next.toUpperCase()} `,
			'--yes'
		]);

		expect(err).toContain(`from ${person.email} to ${next}`);
		expect(err).toContain('end every session of that person (2 live now)');
		expect(status).toBe(0);
		expect(out).toBe(
			`Changed ${person.email} to ${next}. Ended 2 sessions. Announced to both addresses.\n`
		);

		// The address is stored as every address is, and counts as verified.
		expect(await stored(person.id)).toEqual({ email: next, email_verified: true });
		expect(await findUserByEmail(h.db, person.email)).toBeUndefined();
		// Every session of the person is ended, and nobody else's.
		expect(await Promise.all(mine.map((token) => h.probe.authenticates(token)))).toEqual([
			false,
			false
		]);
		expect(await h.probe.authenticates(theirs)).toBe(true);

		// Both addresses are told, in English, with both addresses and the time in the zone of the person.
		for (const address of [person.email, next]) {
			const message = await waitForMessage(address, { since });
			expect(message.subject).toBe('The email address of your teach account was changed');
			expect(message.locale).toBe('en');
			expect(message.text).toContain(`from ${person.email} to ${next}`);
			expect(message.text).toMatch(/\(Europe\/Berlin\)/);
			expect(message.html).toContain(next);
		}

		const [entry, ...rest] = await audit('cli.user.set_email', person.id);
		expect(rest).toEqual([]);
		expect(entry).toMatchObject({
			actor_id: null,
			entity_type: 'user',
			detail: { via: 'cli', operator: 'test-operator', live_sessions: 2, verified: true }
		});
		// The audit log names the account by its id and keeps no address of it.
		const log = JSON.stringify((await h.database.pool.query('select * from audit_log')).rows);
		expect(log).not.toContain(person.email);
		expect(log).not.toContain(next);
	});

	it('writes to a German person in German', async () => {
		const person = await h.person({ locale: 'de' });
		const next = uniqueEmail('neu');
		const since = soon();
		expect((await h.run(['user', 'set-email', person.email, next, '--yes'])).status).toBe(0);
		const message = await waitForMessage(next, { since });
		expect(message.subject).toBe('Die E-Mail-Adresse deines teach-Kontos wurde geändert');
		expect(message.locale).toBe('de');
	});

	it('refuses an address that belongs to another account, or has an invitation pending, and changes nothing', async () => {
		const person = await h.person();
		const other = await h.person();
		const token = await h.probe.signIn(person.id);
		const invited = uniqueEmail('invited');
		await createInvitation(h.db, { email: invited, role: 'member' }, { id: null }, new Date());
		const since = soon();

		const taken = await h.run([
			'user',
			'set-email',
			person.email,
			other.email.toUpperCase(),
			'--yes'
		]);
		expect(taken.status).toBe(1);
		expect(taken.err).toContain('belongs to another account');

		const pending = await h.run(['user', 'set-email', person.email, invited, '--yes']);
		expect(pending.status).toBe(1);
		expect(pending.err).toContain(`teach invitations revoke ${invited}`);

		const same = await h.run([
			'user',
			'set-email',
			person.email,
			person.email.toUpperCase(),
			'--yes'
		]);
		expect(same.status).toBe(1);
		expect(same.err).toContain('has this address already');

		expect((await stored(person.id))?.email).toBe(person.email);
		expect(await h.probe.authenticates(token)).toBe(true);
		expect(await audit('cli.user.set_email', person.id)).toEqual([]);
		await expect(
			waitForMessage(invited, { since, subject: /geändert|changed/, timeoutMs: 800 })
		).rejects.toThrow(/No message/);
	});

	it('is a usage error for addresses that are none, and for a missing address', async () => {
		const person = await h.person();
		for (const argv of [
			['user', 'set-email', 'nonsense', uniqueEmail(), '--yes'],
			['user', 'set-email', person.email, 'nonsense', '--yes'],
			['user', 'set-email', person.email, '--yes'],
			['user', 'set-email', '--yes']
		]) {
			expect((await h.run(argv)).status, argv.join(' ')).toBe(2);
		}
	});

	it('says so when there is no account with the current address', async () => {
		const { status, err } = await h.run([
			'user',
			'set-email',
			uniqueEmail('nobody'),
			uniqueEmail(),
			'--yes'
		]);
		expect(status).toBe(1);
		expect(err).toContain('There is no account for');
	});

	it('changes nothing, and mails nobody, without a confirmation', async () => {
		const person = await h.person();
		const token = await h.probe.signIn(person.id);
		const next = uniqueEmail('unconfirmed');
		const since = soon();

		const unconfirmed = await h.run(['user', 'set-email', person.email, next]);
		expect(unconfirmed.status).toBe(1);
		expect(unconfirmed.err).toContain('no terminal to confirm on');
		const declined = await h.run(['user', 'set-email', person.email, next], {
			interactive: true,
			answers: ['n']
		});
		expect(declined.status).toBe(1);

		expect((await stored(person.id))?.email).toBe(person.email);
		expect(await h.probe.authenticates(token)).toBe(true);
		await expect(waitForMessage(next, { since, timeoutMs: 800 })).rejects.toThrow(/No message/);
	});

	it('changes nothing when Redis cannot be asked about the sessions', async () => {
		const person = await h.person();
		const broken = {
			liveSessions: () =>
				Promise.reject(Object.assign(new Error('closed'), { code: 'ECONNREFUSED' })),
			endSessions: () => Promise.reject(new Error('closed'))
		};
		const { status, err } = await h.run(
			['user', 'set-email', person.email, uniqueEmail(), '--yes'],
			{
				services: { sessions: () => broken }
			}
		);
		expect(status).toBe(1);
		expect(err).toContain('ECONNREFUSED');
		expect((await stored(person.id))?.email).toBe(person.email);
	});

	it('says how to finish when the address changed but the sessions could not be ended', async () => {
		const person = await h.person();
		const next = uniqueEmail('half');
		const flaky = {
			liveSessions: () => Promise.resolve(1),
			endSessions: () => Promise.reject(new Error('lost the connection'))
		};
		const { status, err } = await h.run(['user', 'set-email', person.email, next, '--yes'], {
			services: { sessions: () => flaky }
		});
		expect(status).toBe(1);
		expect(err).toContain('The address was changed, but the sessions could not be ended');
		expect(err).toContain(`teach user sign-out ${next}`);
		expect((await stored(person.id))?.email).toBe(next);
	});

	it('keeps the change and tells the operator when a message to the old address was refused, and still writes to the new one', async () => {
		const person = await h.person();
		const next = uniqueEmail('mailfail');
		const since = soon();
		const refusesOld: Mailer = {
			send: (message) =>
				message.to === person.email
					? Promise.reject(
							Object.assign(new Error(`550 no such mailbox ${person.email}`), { code: 'EENVELOPE' })
						)
					: h.mailer.send(message),
			verify: () => Promise.resolve(),
			close: () => {}
		};

		const { status, out, err } = await h.run(['user', 'set-email', person.email, next, '--yes'], {
			services: { mailer: () => refusesOld }
		});

		expect(status).toBe(1);
		expect(out).toBe(`Changed ${person.email} to ${next}. Ended 0 sessions.\n`);
		expect(err).toContain(
			'The message to the old address could not be sent. Tell the person yourself.'
		);
		expect((await stored(person.id))?.email).toBe(next);
		expect((await waitForMessage(next, { since })).subject).toContain('teach-Kontos');
		const failed = await audit('auth.mail.failed', person.id);
		expect(failed).toHaveLength(1);
		expect(failed[0]).toMatchObject({
			actor_id: null,
			detail: { kind: 'email-changed', to: 'old', reason: 'EENVELOPE', via: 'cli' }
		});
		expect(JSON.stringify(failed)).not.toContain(person.email);
	});

	it('needs the mail settings, and names the one that is missing', async () => {
		const person = await h.person();
		const { status, err } = await h.run(
			['user', 'set-email', person.email, uniqueEmail(), '--yes'],
			{
				env: { MAIL_FROM: undefined }
			}
		);
		expect(status).toBe(1);
		expect(err).toContain('MAIL_FROM');
		expect((await stored(person.id))?.email).toBe(person.email);
	});
});
