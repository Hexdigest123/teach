import { describe, expect, it } from 'vitest';
import { commandHelp, run, type ContextFactory, type RunIo } from './run';
import { commands } from './commands';

// The dispatcher on its own: these never reach a service, so a factory that fails is enough.
const noServices: ContextFactory = () => {
	throw new Error('this must not open a context');
};

async function invoke(argv: string[], env: Record<string, string> = {}) {
	const out: string[] = [];
	const err: string[] = [];
	const io: RunIo = {
		env,
		stdout: (text) => out.push(text),
		stdoutBytes: () => Promise.resolve(),
		stderr: (text) => err.push(text),
		interactive: false,
		stdoutIsTerminal: false,
		ask: () => Promise.resolve(''),
		now: () => new Date(),
		operator: 'test-operator'
	};
	const status = await run(argv, io, noServices);
	return { status, out: out.join(''), err: err.join('') };
}

describe('the command line', () => {
	it('shows its commands and exits with 0 for --help, -h and help', async () => {
		for (const word of ['--help', '-h', 'help']) {
			const { status, out, err } = await invoke([word]);
			expect(status).toBe(0);
			expect(err).toBe('');
			expect(out).toContain('Usage: teach <command> [options]');
			for (const command of commands) expect(out).toContain(command.path.join(' '));
			expect(out).toContain(
				'Exit status: 0 done, 1 failed or refused, 2 the command line is not valid.'
			);
		}
	});

	it('is a usage error without a command, and says so on standard error', async () => {
		const { status, out, err } = await invoke([]);
		expect(status).toBe(2);
		expect(out).toBe('');
		expect(err).toContain('Usage: teach <command>');
	});

	it('is a usage error for a word that is no command', async () => {
		const { status, out, err } = await invoke(['frobnicate']);
		expect(status).toBe(2);
		expect(out).toBe('');
		expect(err).toContain('frobnicate is not a command');
	});

	it('lists the commands of a group, and is a usage error when the group has no command named', async () => {
		const alone = await invoke(['users']);
		expect(alone.status).toBe(2);
		expect(alone.err).toContain('users needs a command');
		expect(alone.err).toContain('users list');

		const wrong = await invoke(['users', 'remove']);
		expect(wrong.status).toBe(2);
		expect(wrong.err).toContain('remove is not a command of users');

		const help = await invoke(['users', '--help']);
		expect(help.status).toBe(0);
		expect(help.out).toContain('users list');
	});

	it('shows the help of a command, with every option it has', async () => {
		for (const command of commands) {
			const { status, out } = await invoke([...command.path, '--help']);
			expect(status).toBe(0);
			expect(out).toContain(`Usage: teach ${command.path.join(' ')}`);
			for (const name of Object.keys(command.options)) expect(out).toContain(`--${name}`);
			expect(out.split('\n')).toEqual(commandHelp(command).concat(['']));
		}
	});

	it('is a usage error for an option that does not exist, and for a missing value', async () => {
		const unknown = await invoke(['users', 'list', '--bogus']);
		expect(unknown.status).toBe(2);
		expect(unknown.err).toContain('--bogus');
		expect(unknown.err).toContain('teach users list --help');

		const missing = await invoke(['users', 'list', '--limit']);
		expect(missing.status).toBe(2);
	});

	it('is a usage error for too many arguments', async () => {
		const { status, err } = await invoke(['status', 'extra']);
		expect(status).toBe(2);
		expect(err).toContain('extra is one argument too many');
	});

	it('names the variable that is missing, and never prints a value', async () => {
		const missing = await invoke(['users', 'list']);
		expect(missing.status).toBe(1);
		expect(missing.err).toContain('DATABASE_URL');

		const invalid = await invoke(['users', 'list'], {
			DATABASE_URL: 'mysql://operator:hunter2-recognisable@db.internal/teach'
		});
		expect(invalid.status).toBe(1);
		expect(invalid.err).toContain('DATABASE_URL');
		expect(invalid.err).not.toContain('hunter2-recognisable');
		expect(invalid.out).not.toContain('hunter2-recognisable');
	});
});
