import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { everyoneAnswer } from './commands/user';
import { createHarness, type Harness } from './testing';

interface AuditRow {
	action: string;
	actor_id: string | null;
	entity_type: string | null;
	entity_id: string | null;
	detail: Record<string, unknown>;
}

describe('teach user sign-out', () => {
	let h: Harness;

	beforeAll(async () => {
		h = await createHarness();
	});
	afterAll(() => h.cleanup());

	const audit = async (): Promise<AuditRow[]> =>
		(
			await h.database.pool.query<AuditRow>(
				"select action, actor_id, entity_type, entity_id, detail from audit_log where action = 'cli.user.sign_out' order by id"
			)
		).rows;

	it('ends every session of one person and none of another, and audits it', async () => {
		const person = await h.person();
		const other = await h.person();
		const mine = [await h.probe.signIn(person.id), await h.probe.signIn(person.id)];
		const theirs = await h.probe.signIn(other.id);

		const { status, out, err } = await h.run(['user', 'sign-out', person.email, '--yes']);

		expect(status).toBe(0);
		expect(err).toContain(`end every session of ${person.email} (2 live now)`);
		expect(out).toBe(`Ended 2 sessions of ${person.email}.\n`);
		expect(await Promise.all(mine.map((token) => h.probe.authenticates(token)))).toEqual([
			false,
			false
		]);
		expect(await h.probe.authenticates(theirs)).toBe(true);

		const entry = (await audit()).find((row) => row.entity_id === person.id);
		expect(entry).toMatchObject({
			actor_id: null,
			entity_type: 'user',
			detail: { via: 'cli', operator: 'test-operator', scope: 'one', sessions: 2 }
		});
		expect(JSON.stringify(entry)).not.toContain(mine[0]);
	});

	it('lets the person sign in again afterwards', async () => {
		const person = await h.person();
		await h.probe.signIn(person.id);
		await h.run(['user', 'sign-out', person.email, '--yes']);
		await new Promise((resolve) => setTimeout(resolve, 5));
		expect(await h.probe.authenticates(await h.probe.signIn(person.id))).toBe(true);
	});

	it('does nothing without a confirmation, and nothing for an account that does not exist', async () => {
		const person = await h.person();
		const token = await h.probe.signIn(person.id);
		const before = (await audit()).length;

		const unconfirmed = await h.run(['user', 'sign-out', person.email]);
		expect(unconfirmed.status).toBe(1);
		expect(unconfirmed.err).toContain('no terminal to confirm on');
		const declined = await h.run(['user', 'sign-out', person.email], {
			interactive: true,
			answers: ['no']
		});
		expect(declined.status).toBe(1);
		expect(await h.probe.authenticates(token)).toBe(true);

		const unknown = await h.run(['user', 'sign-out', 'nobody.here@example.test', '--yes']);
		expect(unknown.status).toBe(1);
		expect(unknown.err).toContain('There is no account for');
		expect((await audit()).length).toBe(before);
	});

	it('is a usage error with neither an address nor --all, with both, and with an address that is none', async () => {
		for (const argv of [
			['user', 'sign-out', '--yes'],
			['user', 'sign-out', 'someone@example.test', '--all', '--yes'],
			['user', 'sign-out', 'not-an-address', '--yes']
		]) {
			const { status } = await h.run(argv);
			expect(status, argv.join(' ')).toBe(2);
		}
	});

	describe('for everyone', () => {
		it('needs --yes, and refuses without it even on a terminal', async () => {
			const person = await h.person();
			const token = await h.probe.signIn(person.id);
			const { status, err, asked } = await h.run(['user', 'sign-out', '--all'], {
				interactive: true,
				answers: [everyoneAnswer]
			});
			expect(status).toBe(2);
			expect(err).toContain('needs --yes');
			expect(asked).toEqual([]);
			expect(await h.probe.authenticates(token)).toBe(true);
		});

		it('refuses without a terminal, even with --yes', async () => {
			const person = await h.person();
			const token = await h.probe.signIn(person.id);
			const { status, err } = await h.run(['user', 'sign-out', '--all', '--yes']);
			expect(status).toBe(1);
			expect(err).toContain('needs a terminal');
			expect(await h.probe.authenticates(token)).toBe(true);
		});

		it('is not confirmed by anything but the words, typed', async () => {
			const person = await h.person();
			const token = await h.probe.signIn(person.id);
			for (const answer of ['y', 'yes', 'sign out', '']) {
				const { status } = await h.run(['user', 'sign-out', '--all', '--yes'], {
					interactive: true,
					answers: [answer]
				});
				expect(status, answer).toBe(1);
			}
			expect(await h.probe.authenticates(token)).toBe(true);
		});

		it('ends the sessions of every account when the words are typed, and audits it', async () => {
			const everyone = await createHarness();
			try {
				const people = [await everyone.person(), await everyone.person(), await everyone.person()];
				const tokens = [
					await everyone.probe.signIn(people[0]?.id ?? ''),
					await everyone.probe.signIn(people[0]?.id ?? ''),
					await everyone.probe.signIn(people[1]?.id ?? ''),
					await everyone.probe.signIn(people[2]?.id ?? '')
				];

				const { status, out, asked } = await everyone.run(['user', 'sign-out', '--all', '--yes'], {
					interactive: true,
					answers: [everyoneAnswer]
				});

				expect(status).toBe(0);
				expect(asked).toEqual([`Type "${everyoneAnswer}" to continue: `]);
				expect(out).toBe('Ended 4 sessions of 3 accounts.\n');
				expect(
					await Promise.all(tokens.map((token) => everyone.probe.authenticates(token)))
				).toEqual([false, false, false, false]);
				const { rows } = await everyone.database.pool.query<AuditRow>(
					"select detail, actor_id from audit_log where action = 'cli.user.sign_out'"
				);
				expect(rows).toHaveLength(1);
				expect(rows[0]).toMatchObject({
					actor_id: null,
					detail: { via: 'cli', scope: 'all', people_done: 3, sessions: 4, complete: true }
				});
			} finally {
				await everyone.cleanup();
			}
		});

		it('says how far it got, and audits that, when Redis fails on the way', async () => {
			const broken = await createHarness();
			try {
				await broken.person();
				await broken.person();
				let calls = 0;
				const flaky = {
					liveSessions: () => Promise.resolve(0),
					endSessions: () =>
						++calls < 2 ? Promise.resolve(1) : Promise.reject(new Error('lost the connection'))
				};
				const { status, err } = await broken.run(['user', 'sign-out', '--all', '--yes'], {
					interactive: true,
					answers: [everyoneAnswer],
					services: { sessions: () => flaky }
				});
				expect(status).toBe(1);
				expect(err).toContain('Stopped after 1 of 2 accounts');
				const { rows } = await broken.database.pool.query<AuditRow>(
					"select detail from audit_log where action = 'cli.user.sign_out'"
				);
				expect(rows[0]?.detail).toMatchObject({ people_done: 1, sessions: 1, complete: false });
			} finally {
				await broken.cleanup();
			}
		});
	});
});
