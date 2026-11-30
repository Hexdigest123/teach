import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { commands } from './commands';
import { createHarness, type Harness } from './testing';

// A secret that nothing else contains. It sits in every variable that holds one, and no command,
// whether it works or fails, may write it to standard output or standard error.
const entry = fileURLToPath(new URL('./main.ts', import.meta.url));
const mark = 'LEAKTEST-5d0f8c1e';
const fakes = {
	BETTER_AUTH_SECRET: `secret-${mark}-0123456789abcdef0123456789`,
	SMTP_PASS: `smtp-${mark}-password`
};
const databasePassword = `dbpw-${mark}`;
const redisPassword = `redispw-${mark}`;

function teach(args: string[], env: Record<string, string>) {
	const result = spawnSync('bun', [entry, ...args], {
		env: { PATH: process.env.PATH ?? '', ...env },
		encoding: 'utf8',
		input: '',
		timeout: 30_000
	});
	return { status: result.status, text: `${result.stdout}\n${result.stderr}` };
}

describe('the secrets of the environment', () => {
	let h: Harness;

	beforeAll(async () => {
		h = await createHarness();
	});
	afterAll(() => h.cleanup());

	// Commands that read what is in the database and say what they find.
	const reads = [['status'], ['users', 'list']];

	it('are in no output of a command that works', () => {
		const env = { ...h.env, ...fakes, SMTP_USER: 'operator' };
		// The fake secret and the fake mail password replace the real ones: status verifies the mail
		// server with them and fails, which is an output too.
		for (const args of reads) {
			const { text } = teach(args, env);
			expect(text, args.join(' ')).not.toContain(mark);
		}
	});

	it('are in no output of a command that fails to connect, nor of one with a variable that is not valid', () => {
		const unreachable = {
			...h.env,
			...fakes,
			DATABASE_URL: `postgres://teach:${databasePassword}@127.0.0.1:1/teach`,
			REDIS_URL: `redis://:${redisPassword}@127.0.0.1:1`
		};
		for (const args of reads) {
			const { status, text } = teach(args, unreachable);
			expect(status, args.join(' ')).toBe(1);
			expect(text, args.join(' ')).not.toContain(mark);
		}

		// A secret that is too short, and a database address of another kind.
		const invalid = {
			...h.env,
			BETTER_AUTH_SECRET: `short-${mark}`,
			DATABASE_URL: `mysql://operator:${databasePassword}@db.internal/teach`
		};
		for (const args of reads) {
			const { text } = teach(args, invalid);
			expect(text, args.join(' ')).not.toContain(mark);
		}
	});

	it('are in no help text and no usage error', () => {
		const env = { ...h.env, ...fakes };
		const invocations = [
			['--help'],
			[],
			['bogus'],
			...commands.map((command) => [...command.path, '--help']),
			...commands.map((command) => [...command.path, '--bogus'])
		];
		for (const args of invocations) {
			expect(teach(args, env).text, args.join(' ')).not.toContain(mark);
		}
	});
});
