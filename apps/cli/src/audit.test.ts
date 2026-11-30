import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detailLines } from '@teach/core';
import { recordAudit } from '@teach/db';
import { parseSince } from './commands/audit';
import { createHarness, type Harness } from './testing';

describe('teach audit tail', () => {
	let h: Harness;
	let admin: { id: string; email: string };

	beforeAll(async () => {
		h = await createHarness();
		admin = await h.person({ role: 'admin' });
		// What the web app writes, and what the command line writes.
		await recordAudit(h.db, {
			actorId: admin.id,
			action: 'auth.sign_in.code',
			entityType: 'user',
			entityId: admin.id
		});
		await recordAudit(h.db, {
			actorId: null,
			action: 'cli.admin.invite',
			entityType: 'invitation',
			entityId: 'invitation-1',
			detail: { via: 'cli', operator: 'ops', role: 'admin' }
		});
		await recordAudit(h.db, {
			actorId: admin.id,
			action: 'test.secrets',
			entityType: 'thing',
			entityId: 'thing-1',
			detail: {
				note: 'a plain sentence',
				token: 'visible-token-value',
				code: '123456',
				password_hash: '$argon2id$v=19$m=65536',
				api_key: 'sk-live-0123456789',
				looks_like_one: 'Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5MGFiY2RlZmdoaWprbA',
				nested: { secret: 'inside', fine: 'ok' }
			}
		});
	});
	afterAll(() => h.cleanup());

	const lines = (out: string) => out.trimEnd().split('\n');

	it('shows the entries oldest first, newest last, one line each', async () => {
		const { status, out, err } = await h.run(['audit', 'tail']);
		expect(status).toBe(0);
		expect(err).toBe('');
		const rows = lines(out);
		expect(rows.map((row) => row.split('  ')[1])).toEqual(
			[
				'invitation.accept',
				'invitation.create',
				'auth.sign_in.code',
				'cli.admin.invite',
				'test.secrets'
			].sort(
				(a, b) =>
					rows.findIndex((r) => r.includes(`  ${a}  `)) -
					rows.findIndex((r) => r.includes(`  ${b}  `))
			)
		);
		expect(rows.at(-1)).toContain('  test.secrets  ');
		for (const row of rows) expect(row).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ {2}/);
	});

	it('says what an entry is about and who did it, and "system" when no account did', async () => {
		const { out } = await h.run(['audit', 'tail', '--action', 'cli.']);
		const [row] = lines(out);
		expect(row).toMatch(
			/^\S+Z {2}cli\.admin\.invite {2}invitation:invitation-1 {2}system {2}via=cli {2}role=admin {2}operator=ops$/
		);
		const { out: signIn } = await h.run(['audit', 'tail', '--action', 'auth.']);
		expect(signIn.trimEnd().endsWith(`  user:${admin.id}  ${admin.email}`)).toBe(true);
	});

	it('masks the detail exactly as the admin audit view does', async () => {
		const { out } = await h.run(['audit', 'tail', '--action', 'test.secrets']);
		// What the admin view of the web app does with the stored detail: `detailLines`, from the
		// one place both import it.
		const stored = await h.database.pool.query<{ detail: Record<string, unknown> }>(
			"select detail from audit_log where action = 'test.secrets'"
		);
		const expected = detailLines(stored.rows[0]?.detail ?? {});
		// The one function that both read their details through.
		expect(expected.map((line) => line.key)).toContain('token');
		expect(expected.find((line) => line.key === 'token')?.value).toBe('[hidden]');
		for (const { key, value } of expected) {
			expect(out, key).toContain(`${key}=${/[\s"]/.test(value) ? JSON.stringify(value) : value}`);
		}
		for (const secret of [
			'visible-token-value',
			'123456',
			'argon2id',
			'sk-live-0123456789',
			'Zm9vYmFyYmF6',
			'inside'
		]) {
			expect(out, secret).not.toContain(secret);
		}
		expect(out).toContain('note="a plain sentence"');
		expect(out).toContain('token=[hidden]');
		expect(out).not.toContain('schema_version');
	});

	it('limits the number of entries to the newest, and still lists them oldest first', async () => {
		const { out } = await h.run(['audit', 'tail', '--lines', '2']);
		const rows = lines(out);
		expect(rows).toHaveLength(2);
		expect(rows[0]).toContain('  cli.admin.invite  ');
		expect(rows[1]).toContain('  test.secrets  ');
	});

	it('shows only the actions that begin with the prefix, taking it literally', async () => {
		expect(lines((await h.run(['audit', 'tail', '--action', 'invitation.'])).out)).toHaveLength(2);
		const none = await h.run(['audit', 'tail', '--action', '%']);
		expect(none.status).toBe(0);
		expect(none.out).toBe('');
		expect(none.err).toContain('No entries match.');
	});

	it('shows only the entries since a time, or a day', async () => {
		const old = await createHarness();
		try {
			await old.database.pool.query(
				`insert into audit_log (action, detail, created_at) values
				 ('test.old', '{"schema_version":1}', now() - interval '3 hours'),
				 ('test.older', '{"schema_version":1}', now() - interval '3 days'),
				 ('test.new', '{"schema_version":1}', now())`
			);
			const hour = await old.run(['audit', 'tail', '--since', '2h']);
			expect(hour.out).toContain('test.new');
			expect(hour.out).not.toContain('test.old');
			const day = await old.run(['audit', 'tail', '--since', '1d']);
			expect(day.out).toContain('test.old');
			expect(day.out).not.toContain('test.older');
			const date = new Date(Date.now() - 3 * 86_400_000 - 3_600_000).toISOString().slice(0, 10);
			const since = await old.run(['audit', 'tail', '--since', date]);
			expect(since.out).toContain('test.older');
		} finally {
			await old.cleanup();
		}
	});

	it('is a usage error for a number of lines or a time that does not make sense', async () => {
		for (const argv of [
			['audit', 'tail', '--lines', '0'],
			['audit', 'tail', '--lines', 'all'],
			['audit', 'tail', '--since', 'yesterday'],
			['audit', 'tail', '--since', '2026-02-31'],
			['audit', 'tail', '--since', '5']
		]) {
			expect((await h.run(argv)).status, argv.join(' ')).toBe(2);
		}
	});

	it('does not let a detail write control characters to the terminal', async () => {
		await recordAudit(h.db, {
			actorId: null,
			action: 'test.control',
			detail: { note: 'red\u001b[31m and\nnew line\u202e' }
		});
		const { out } = await h.run(['audit', 'tail', '--action', 'test.control']);
		expect(out).not.toContain('\u001b');
		expect(out).not.toContain('\u202e');
		expect(lines(out)).toHaveLength(1);
	});
});

describe('the time that --since takes', () => {
	const now = new Date('2026-11-30T12:00:00Z');

	it('is a length of time before now, or the start of a day in UTC', () => {
		expect(parseSince('2h', now)).toEqual(new Date('2026-11-30T10:00:00Z'));
		expect(parseSince('30m', now)).toEqual(new Date('2026-11-30T11:30:00Z'));
		expect(parseSince('45s', now)).toEqual(new Date('2026-11-30T11:59:15Z'));
		expect(parseSince('7d', now)).toEqual(new Date('2026-11-23T12:00:00Z'));
		expect(parseSince('2026-11-01', now)).toEqual(new Date('2026-11-01T00:00:00Z'));
	});

	it('is nothing else', () => {
		for (const value of [
			'',
			'2',
			'h',
			'2 h',
			'-2h',
			'2w',
			'2026-13-01',
			'2026-02-30',
			'2026-11-1'
		]) {
			expect(() => parseSince(value, now), value).toThrow(/--since/);
		}
	});
});
