import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { schema } from '@teach/db';
import { createHarness, uniqueEmail, type Harness } from './testing';

describe('teach users list', () => {
	let h: Harness;
	let ada: string;
	let ben: string;

	beforeAll(async () => {
		h = await createHarness();
		ada = (await h.person({ name: 'Ada Admin', role: 'admin', locale: 'en' })).email;
		ben = (await h.person({ name: 'Ben Member' })).email;
	});
	afterAll(() => h.cleanup());

	const lines = (out: string) => out.trimEnd().split('\n');

	it('lists name, address, role, language, creation time and passkeys, newest first', async () => {
		const { status, out, err } = await h.run(['users', 'list']);

		expect(status).toBe(0);
		expect(err).toBe('');
		const [header, first, second] = lines(out);
		expect(header).toMatch(/^NAME\s+EMAIL\s+ROLE\s+LANGUAGE\s+CREATED \(UTC\)\s+PASSKEYS$/);
		expect(first).toMatch(
			new RegExp(
				`^Ben Member\\s+${ben.replace('.', '\\.')}\\s+member\\s+de\\s+\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\dZ\\s+0$`
			)
		);
		expect(second).toMatch(
			new RegExp(`^Ada Admin\\s+${ada.replace('.', '\\.')}\\s+admin\\s+en\\s+`)
		);
	});

	it('counts the passkeys of a person', async () => {
		const { id, email } = await h.person({ name: 'Passkey Person' });
		await h.db.insert(schema.passkey).values(
			['a', 'b', 'c'].map((suffix) => ({
				userId: id,
				credentialID: `${id}-${suffix}`,
				publicKey: 'public-key',
				counter: 0,
				deviceType: 'singleDevice',
				backedUp: false
			}))
		);
		const { out } = await h.run(['users', 'list', '--search', email]);
		expect(lines(out)[1]).toMatch(/\s3$/);
	});

	it('filters by role and by a text, and limits the number', async () => {
		const admins = await h.run(['users', 'list', '--role', 'admin']);
		expect(lines(admins.out)).toHaveLength(2);
		expect(admins.out).toContain(ada);
		expect(admins.out).not.toContain(ben);

		const search = await h.run(['users', 'list', '--search', 'BEN MEM']);
		expect(search.out).toContain(ben);
		expect(search.out).not.toContain(ada);

		const none = await h.run(['users', 'list', '--search', 'nobody-has-this-name']);
		expect(none.status).toBe(0);
		expect(none.out).toBe('No accounts match.\n');

		const limited = await h.run(['users', 'list', '--limit', '1']);
		expect(lines(limited.out)).toHaveLength(2);
		expect(limited.err).toMatch(/Showing 1 of \d+\. Use --limit to see more\./);
	});

	it('is a usage error for a role or a limit that does not make sense', async () => {
		for (const argv of [
			['users', 'list', '--role', 'owner'],
			['users', 'list', '--limit', '0'],
			['users', 'list', '--limit', 'many'],
			['users', 'list', '--limit', '-3']
		]) {
			const { status, out, err } = await h.run(argv);
			expect(status, argv.join(' ')).toBe(2);
			expect(out).toBe('');
			expect(err).toContain('teach users list');
		}
	});

	it('does not let a name write control characters to the terminal', async () => {
		const email = uniqueEmail('control');
		await h.person({ email, name: 'Eve' });
		await h.database.pool.query('update "user" set name = $1 where email = $2', [
			'Eve\u001b[2J\u001b[31m\nEvil\u202e',
			email
		]);
		const { out } = await h.run(['users', 'list', '--search', email]);
		expect(out).not.toContain('\u001b');
		expect(out).not.toContain('\u202e');
		expect(lines(out)).toHaveLength(2);
		expect(out).toContain('Eve?[2J?[31m?Evil?');
	});
});
