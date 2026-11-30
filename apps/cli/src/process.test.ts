import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInvitation, databaseContents } from '@teach/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, uniqueEmail, type Harness } from './testing';

// The real entry point, as a process: exit statuses, what goes to which stream, and the
// wrapper that the image installs. The environment is exactly what a test gives it.
const entry = fileURLToPath(new URL('./main.ts', import.meta.url));
const wrapper = fileURLToPath(new URL('../bin/teach', import.meta.url));

function start(command: string, args: string[], env: Record<string, string>, input = '') {
	const result = spawnSync(command, args, {
		env: { PATH: process.env.PATH ?? '', ...env },
		encoding: 'utf8',
		input,
		timeout: 30_000
	});
	return { status: result.status, out: result.stdout, err: result.stderr };
}

const teach = (args: string[], env: Record<string, string> = {}, input = '') =>
	start('bun', [entry, ...args], env, input);

describe('the teach process', () => {
	let h: Harness;

	beforeAll(async () => {
		h = await createHarness();
	});
	afterAll(() => h.cleanup());

	it('shows its help on standard output and exits with 0', () => {
		const { status, out, err } = teach(['--help']);
		expect(status).toBe(0);
		expect(err).toBe('');
		expect(out).toContain('Usage: teach <command> [options]');
		expect(out).toContain('users list');
	});

	it('exits with 2 and writes to standard error for a command line that is not valid', () => {
		for (const args of [[], ['nonsense'], ['users', 'list', '--bogus'], ['status', 'extra']]) {
			const { status, out, err } = teach(args);
			expect(status, args.join(' ')).toBe(2);
			expect(out).toBe('');
			expect(err).not.toBe('');
		}
	});

	it('exits with 1 and names the variables that are missing, without a stack trace', () => {
		const { status, out, err } = teach(['users', 'list']);
		expect(status).toBe(1);
		expect(out).toBe('');
		expect(err).toContain('DATABASE_URL');
		expect(err).not.toContain('    at ');
	});

	it('lists accounts from the database of its environment', async () => {
		const person = await h.person({ name: 'Process Person' });
		const { status, out, err } = teach(['users', 'list'], h.env);
		expect(err).toBe('');
		expect(status).toBe(0);
		expect(out).toContain(person.email);
	});

	it('reports on the services of its environment and exits with 0 when they are in order', () => {
		const { status, out } = teach(['status'], h.env);
		expect(out).toContain('Everything is in order.');
		expect(status).toBe(0);
	});

	it('exits with 1 from status when Redis cannot be reached', () => {
		const { status, out } = teach(['status'], { ...h.env, REDIS_URL: 'redis://127.0.0.1:1' });
		expect(status).toBe(1);
		expect(out).toMatch(/Redis\s+FAILED/);
	});

	it('is started by the wrapper, directly and through a link, from any directory', () => {
		const direct = start(wrapper, ['--help'], {});
		expect(direct.status).toBe(0);
		expect(direct.out).toContain('Usage: teach');

		const directory = mkdtempSync(join(tmpdir(), 'teach-bin-'));
		try {
			symlinkSync(wrapper, join(directory, 'teach'));
			const linked = start(join(directory, 'teach'), ['users', 'list'], h.env);
			expect(linked.err).toBe('');
			expect(linked.status).toBe(0);
			expect(linked.out).toContain('NAME');
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});
	it('refuses a change without --yes when nobody can be asked, and changes nothing', async () => {
		const email = uniqueEmail('process');
		await createInvitation(h.db, { email, role: 'member' }, { id: null }, new Date());
		const { status, out, err } = teach(['invitations', 'revoke', email], h.env);
		expect(status).toBe(1);
		expect(out).toBe('');
		expect(err).toContain('This will:');
		expect(err).toContain('no terminal to confirm on');
		const { rows } = await h.database.pool.query(
			'select 1 from invitation where email = $1 and revoked_at is null',
			[email]
		);
		expect(rows).toHaveLength(1);

		const confirmed = teach(['invitations', 'revoke', email, '--yes'], h.env);
		expect(confirmed.status).toBe(0);
	});

	it('exports to standard output when that is not a terminal, and a second process restores the dump', async () => {
		const target = await createHarness({ migrate: false });
		const directory = mkdtempSync(join(tmpdir(), 'teach-roundtrip-'));
		try {
			const exported = teach(['db', 'export'], h.env);
			expect(exported.status).toBe(0);
			expect(exported.out).toContain('CREATE TABLE public."user"');
			expect(exported.err).toContain('keep it as private as the database itself');

			const file = join(directory, 'dump.sql');
			writeFileSync(file, exported.out, { mode: 0o600 });
			const restored = teach(['db', 'restore', file, '--yes'], target.env);
			expect(restored.err).toContain('This will:');
			expect(restored.status).toBe(0);
			expect((await databaseContents(target.db)).relations).toContain('public.user');
			// Both are audited, each in the database that it concerns.
			const audited = async (h: Harness, action: string) =>
				(
					await h.database.pool.query<{ detail: Record<string, unknown> }>(
						'select detail from audit_log where action = $1',
						[action]
					)
				).rows;
			expect(await audited(h, 'cli.db.export')).toEqual([
				expect.objectContaining({
					detail: expect.objectContaining({
						via: 'cli',
						mode: 'full',
						bytes: Buffer.byteLength(exported.out)
					}) as unknown
				})
			]);
			expect(await audited(target, 'cli.db.restore')).toHaveLength(1);
			const copies = await target.database.pool.query<{ count: string }>(
				'select count(*) from "user"'
			);
			const originals = await h.database.pool.query<{ count: string }>(
				'select count(*) from "user"'
			);
			expect(copies.rows[0]?.count).toBe(originals.rows[0]?.count);

			// The database that took the dump is not empty any more.
			const again = teach(['db', 'restore', file, '--yes'], target.env);
			expect(again.status).toBe(1);
			expect(again.err).toContain('is not empty');
		} finally {
			rmSync(directory, { recursive: true, force: true });
			await target.cleanup();
		}
	});
});
