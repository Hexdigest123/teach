import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './testing';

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
});
