import { createInterface } from 'node:readline';
import { userInfo } from 'node:os';
import { createContext } from './real-context';
import { run, type RunIo } from './run';

/** Asks on standard error, so that standard output carries nothing but results. */
function ask(question: string): Promise<string> {
	const lines = createInterface({ input: process.stdin, output: process.stderr, terminal: false });
	return new Promise((resolve) => {
		process.stderr.write(question);
		lines.once('line', (line) => {
			lines.close();
			resolve(line);
		});
		lines.once('close', () => resolve(''));
	});
}

function operator(): string {
	try {
		return userInfo().username;
	} catch {
		return process.env.USER ?? process.env.LOGNAME ?? 'unknown';
	}
}

const io: RunIo = {
	env: process.env,
	stdout: (text) => process.stdout.write(text),
	stdoutBytes: (chunk) => new Promise((resolve) => process.stdout.write(chunk, () => resolve())),
	stderr: (text) => process.stderr.write(text),
	interactive: process.stdin.isTTY === true && process.stderr.isTTY === true,
	stdoutIsTerminal: process.stdout.isTTY === true,
	ask,
	now: () => new Date(),
	operator: operator()
};

const status = await run(process.argv.slice(2), io, createContext);
// Whatever a library left open must not hold the process: the status is decided. What was
// written is flushed first, because a pipe may not have taken it yet.
process.stdout.write('', () => process.stderr.write('', () => process.exit(status)));
