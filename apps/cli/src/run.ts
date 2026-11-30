import { parseArgs } from 'node:util';
import { EnvError, parseEnv } from '@teach/config';
import type { Command, OptionValues, Parsed } from './command';
import type { Context } from './context';
import { Failure, UsageError } from './errors';
import { commands } from './commands';
import { createRedactor, secretsOf } from './redact';

export interface RunIo {
	/** The whole environment of the process. */
	env: Record<string, string | undefined>;
	stdout: (text: string) => void;
	stderr: (text: string) => void;
	interactive: boolean;
	stdoutIsTerminal: boolean;
	ask: (question: string) => Promise<string>;
	now: () => Date;
	operator: string;
}

/**
 * Makes the context of a command from what the command needs. The default opens the real
 * connections when they are first used; tests give their own.
 */
export type ContextFactory = (
	command: Command,
	env: Context['env'],
	io: RunIo,
	say: Pick<Context, 'out' | 'err'>
) => { context: Context; close: () => Promise<void> };

const topic = 'teach';

function groups(): string[] {
	return [...new Set(commands.map((command) => command.path[0] ?? ''))];
}

export function mainHelp(): string[] {
	const lines = [
		'The operator command line of teach.',
		'',
		'Usage: teach <command> [options]',
		'',
		'Commands:'
	];
	const width = Math.max(...commands.map((command) => command.path.join(' ').length));
	for (const command of commands) {
		lines.push(`  ${command.path.join(' ').padEnd(width)}  ${command.summary}`);
	}
	lines.push(
		'',
		'Run `teach <command> --help` for the options of one command.',
		'',
		'The settings come from the environment, as for the web app: DATABASE_URL, REDIS_URL, ORIGIN,',
		'BETTER_AUTH_SECRET and the SMTP_* and MAIL_FROM variables. Each command reads only what it needs.',
		'',
		'Every command that changes something says what it will do and asks for confirmation on a',
		'terminal. A script passes --yes; without a terminal and without --yes nothing is changed.',
		'Every change is written to the audit log with no actor and the detail {via: "cli", operator}.',
		'',
		'Exit status: 0 done, 1 failed or refused, 2 the command line is not valid.'
	);
	return lines;
}

export function commandHelp(command: Command): string[] {
	const lines = [
		`${command.summary}`,
		'',
		`Usage: ${topic} ${command.path.join(' ')} ${command.usage}`.trimEnd(),
		'',
		...command.description.split('\n')
	];
	const options = Object.entries(command.options);
	lines.push('', 'Options:');
	const label = (name: string, spec: Command['options'][string]) =>
		`${spec.short === undefined ? '    ' : `-${spec.short}, `}--${name}${spec.value === undefined ? '' : ` <${spec.value}>`}`;
	const all = [
		...options.map(([name, spec]) => [label(name, spec), spec.description] as const),
		['-h, --help', 'Show this text.'] as const
	];
	const width = Math.max(...all.map(([left]) => left.length));
	for (const [left, description] of all) lines.push(`  ${left.padEnd(width)}  ${description}`);
	return lines;
}

function groupHelp(group: string): string[] {
	const members = commands.filter((command) => command.path[0] === group);
	const width = Math.max(...members.map((command) => command.path.join(' ').length));
	return [
		`Usage: ${topic} ${group} <command> [options]`,
		'',
		'Commands:',
		...members.map((command) => `  ${command.path.join(' ').padEnd(width)}  ${command.summary}`)
	];
}

function parse(command: Command, args: string[]): Parsed & { help: boolean } {
	let parsed;
	try {
		parsed = parseArgs({
			args,
			allowPositionals: true,
			strict: true,
			options: {
				...Object.fromEntries(
					Object.entries(command.options).map(([name, spec]) => [
						name,
						{ type: spec.type, ...(spec.short === undefined ? {} : { short: spec.short }) }
					])
				),
				help: { type: 'boolean', short: 'h' }
			}
		});
	} catch (error) {
		throw new UsageError(
			error instanceof Error ? firstLine(error.message) : 'The options are not valid.'
		);
	}
	const values = parsed.values as OptionValues;
	const help = values.help === true;
	delete values.help;
	return { values, positionals: parsed.positionals, help };
}

function firstLine(text: string): string {
	return text.split('\n')[0] ?? text;
}

/** What can be said about an error that nobody expected, without a stack and without values. */
function describe(error: unknown): string {
	if (error instanceof Error) {
		const code = (error as { code?: unknown }).code;
		const name = typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? code : error.name;
		return `${name}: ${firstLine(error.message)}`;
	}
	return 'unknown error';
}

/**
 * Runs the command line `argv` (without `bun` and the script) and resolves with the exit
 * status: 0 done, 1 failed or refused, 2 the command line is not valid.
 */
export async function run(argv: string[], io: RunIo, makeContext: ContextFactory): Promise<number> {
	const redact = createRedactor(secretsOf(io.env));
	const out = (line: string) => io.stdout(`${redact(line)}\n`);
	const err = (line: string) => io.stderr(`${redact(line)}\n`);
	const say = { out, err };

	const [first] = argv;
	if (first === undefined) {
		for (const line of mainHelp()) err(line);
		return 2;
	}
	if (first === '--help' || first === '-h' || first === 'help') {
		for (const line of mainHelp()) out(line);
		return 0;
	}

	const command = commands.find((candidate) => candidate.path.every((word, i) => argv[i] === word));
	if (command === undefined) {
		const group = groups().includes(first) ? first : undefined;
		if (group !== undefined) {
			const wantsHelp = argv.slice(1).some((word) => word === '--help' || word === '-h');
			const lines = groupHelp(group);
			if (wantsHelp) {
				for (const line of lines) out(line);
				return 0;
			}
			err(
				argv[1] === undefined
					? `teach: ${group} needs a command.`
					: `teach: ${argv[1]} is not a command of ${group}.`
			);
			for (const line of lines) err(line);
			return 2;
		}
		err(`teach: ${first} is not a command. Run \`teach --help\` for the list.`);
		return 2;
	}

	try {
		const parsed = parse(command, argv.slice(command.path.length));
		if (parsed.help) {
			for (const line of commandHelp(command)) out(line);
			return 0;
		}
		const required = command.requiredPositionals ?? command.positionals.length;
		if (parsed.positionals.length < required) {
			throw new UsageError(
				`${command.positionals[parsed.positionals.length] ?? 'an argument'} is missing.`
			);
		}
		if (parsed.positionals.length > command.positionals.length) {
			throw new UsageError(
				`${parsed.positionals[command.positionals.length]} is one argument too many.`
			);
		}

		let env: Context['env'];
		try {
			env = parseEnv(io.env, command.env);
		} catch (error) {
			if (error instanceof EnvError) throw new Failure(error.message);
			throw error;
		}

		const { context, close } = makeContext(command, env, io, say);
		try {
			return await command.run(context, { values: parsed.values, positionals: parsed.positionals });
		} finally {
			await close().catch(() => undefined);
		}
	} catch (error) {
		if (error instanceof UsageError) {
			err(`teach ${command.path.join(' ')}: ${error.message}`);
			err(`Run \`teach ${command.path.join(' ')} --help\` for the usage.`);
			return 2;
		}
		if (error instanceof Failure) {
			err(`teach: ${error.message}`);
			return 1;
		}
		err(`teach: unexpected error: ${describe(error)}`);
		return 1;
	}
}
