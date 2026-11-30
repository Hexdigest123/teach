import { spawn } from 'node:child_process';
import { Failure } from './errors';

/** Splits a command such as `docker compose exec -T postgres pg_dump` into its words; quotes group words. */
export function splitCommand(text: string): string[] {
	const words: string[] = [];
	let current = '';
	let started = false;
	let quote: '"' | "'" | undefined;
	for (let index = 0; index < text.length; index++) {
		const character = text.charAt(index);
		if (quote !== undefined) {
			if (character === quote) quote = undefined;
			else if (character === '\\' && quote === '"' && index + 1 < text.length) {
				current += text.charAt(++index);
			} else current += character;
		} else if (character === '"' || character === "'") {
			quote = character;
			started = true;
		} else if (character === '\\' && index + 1 < text.length) {
			current += text.charAt(++index);
			started = true;
		} else if (/\s/.test(character)) {
			if (started) words.push(current);
			current = '';
			started = false;
		} else {
			current += character;
			started = true;
		}
	}
	if (quote !== undefined) throw new Failure('A quote in the command is not closed.');
	if (started) words.push(current);
	return words;
}

export interface Tool {
	/** What the operator calls it: `pg_dump` or `psql`. */
	name: string;
	/** The environment variable that replaces it. */
	variable: string;
	command: string;
	/** The words of an override that come before the options. */
	prefix: string[];
}

/** The client program to run: the one in the variable, if it is set, and else the one on the path. */
export function toolFor(
	env: Record<string, string | undefined>,
	name: 'pg_dump' | 'psql',
	variable: 'PG_DUMP' | 'PSQL'
): Tool {
	const override = env[variable];
	const words = override === undefined || override.trim() === '' ? [name] : splitCommand(override);
	const [command, ...prefix] = words;
	if (command === undefined) throw new Failure(`${variable} is empty.`);
	return { name, variable, command, prefix };
}

/** The hint that goes with every failure to find or use a client program. */
export function toolHint(tool: Tool): string {
	const example =
		tool.name === 'pg_dump'
			? 'PG_DUMP="docker compose exec -T -e PGPASSWORD postgres pg_dump"'
			: 'PSQL="docker compose exec -T -e PGPASSWORD postgres psql"';
	return `Install the PostgreSQL 18 client (the package postgresql-client-18), or set ${tool.variable} to a command that runs ${tool.name} where it can reach the database, for example ${example}.`;
}

export interface Finished {
	code: number | null;
	stdout: string;
	stderr: string;
	/** Set when the program could not be started at all, such as ENOENT. */
	spawnError?: NodeJS.ErrnoException;
}

/** Runs a program and collects what it writes, up to a limit, so that a dump cannot fill the memory. */
export function runCollecting(
	command: string,
	args: readonly string[],
	env: Record<string, string>
): Promise<Finished> {
	return new Promise((resolve) => {
		const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
		let stdout = '';
		let stderr = '';
		child.stdout.on(
			'data',
			(chunk: Buffer) => (stdout = (stdout + chunk.toString()).slice(-8_192))
		);
		child.stderr.on(
			'data',
			(chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-8_192))
		);
		child.on('error', (error: NodeJS.ErrnoException) => {
			resolve({ code: null, stdout, stderr, spawnError: error });
		});
		child.on('close', (code) => resolve({ code, stdout, stderr }));
	});
}

/** The major version in the output of `--version`: `pg_dump (PostgreSQL) 18.7 (Debian ...)`. */
export function majorVersionOf(output: string): number | undefined {
	const match = /\(PostgreSQL\)\s+(\d+)/.exec(output) ?? /\b(\d{2})\.\d+/.exec(output);
	return match === null ? undefined : Number(match[1]);
}

/**
 * Finds out which version a client program is, or says in words that can be acted on why it
 * cannot be used.
 */
export async function clientMajor(tool: Tool, env: Record<string, string>): Promise<number> {
	const result = await runCollecting(tool.command, [...tool.prefix, '--version'], env);
	if (result.spawnError !== undefined || result.code !== 0) {
		throw new Failure(`${tool.name} could not be run. ${toolHint(tool)}`);
	}
	const major = majorVersionOf(result.stdout);
	if (major === undefined) {
		throw new Failure(`${tool.name} did not say which version it is. ${toolHint(tool)}`);
	}
	return major;
}

export interface Connection {
	host: string;
	port: string;
	user: string;
	database: string;
	/** Goes to the program in its environment, never on its command line. */
	password: string;
	sslmode: string | undefined;
}

/** The parts of a DATABASE_URL that the client programs take. */
export function connectionOf(url: string): Connection {
	const parsed = new URL(url);
	const database = decodeURIComponent(parsed.pathname.slice(1));
	// A name that begins with a dash or has an equals sign in it would be read as an option or as
	// a connection string by the program.
	if (!/^[A-Za-z0-9_][A-Za-z0-9_.$-]*$/.test(database)) {
		throw new Failure(
			'The database name in DATABASE_URL cannot be passed to the PostgreSQL client.'
		);
	}
	return {
		host: parsed.hostname.replace(/^\[|\]$/g, '') || 'localhost',
		port: parsed.port || '5432',
		user: decodeURIComponent(parsed.username),
		database,
		password: decodeURIComponent(parsed.password),
		sslmode: parsed.searchParams.get('sslmode') ?? undefined
	};
}

/** The options that say where the database is; the password is not among them. */
export function connectionOptions(connection: Connection): string[] {
	return [
		`--host=${connection.host}`,
		`--port=${connection.port}`,
		...(connection.user === '' ? [] : [`--username=${connection.user}`]),
		`--dbname=${connection.database}`,
		'--no-password'
	];
}

/** What the program is given in its environment: where to find programs, and the password. */
export function connectionEnvironment(
	connection: Connection,
	env: Record<string, string | undefined>
): Record<string, string> {
	return {
		PATH: env.PATH ?? process.env.PATH ?? '',
		...(connection.password === '' ? {} : { PGPASSWORD: connection.password }),
		...(connection.sslmode === undefined ? {} : { PGSSLMODE: connection.sslmode })
	};
}
