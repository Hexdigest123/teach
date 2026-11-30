import { spawn } from 'node:child_process';
import {
	closeSync,
	fstatSync,
	openSync,
	readFileSync,
	renameSync,
	statSync,
	unlinkSync
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { countTables, databaseContents, recordAudit, serverMajorVersion } from '@teach/db';
import { migrationStatus, runMigrations } from '@teach/db/migrate';
import { flag, text, yesOption, type Command } from '../command';
import type { Context } from '../context';
import { confirmChange } from '../confirm';
import { describeError, Failure, UsageError } from '../errors';
import { printable } from '../format';
import { declared, via } from './shared';
import {
	clientMajor,
	connectionEnvironment,
	connectionOf,
	connectionOptions,
	toolFor,
	toolHint,
	type Tool
} from '../postgres';

export const dbMigrate: Command = {
	path: ['db', 'migrate'],
	summary: 'Apply the migrations that the database has not seen.',
	usage: '[--yes]',
	description: [
		'Applies the migrations of this release in order, the same code as `bun run db:migrate`. When',
		'there is nothing to apply it says so and asks nothing. A database that holds migrations this',
		'release does not know belongs to a newer release, and is left alone.'
	].join('\n'),
	options: { yes: yesOption },
	positionals: [],
	env: ['DATABASE_URL'],
	async run(ctx, { values }) {
		const db = ctx.db();
		const before = await migrationStatus(db);
		if (before.applied > before.onDisk.length) {
			throw new Failure(
				`The database records ${before.applied} migrations and this release knows ${before.onDisk.length}: it belongs to a newer release. Nothing was changed.`
			);
		}
		if (before.pending.length === 0) {
			ctx.out(`Nothing to apply: all ${before.onDisk.length} migrations are applied.`);
			return 0;
		}
		await confirmChange(
			ctx,
			[
				`apply ${before.pending.length} ${before.pending.length === 1 ? 'migration' : 'migrations'} to the database: ${before.pending.join(', ')}`
			],
			{ yes: flag(values, 'yes') }
		);
		await runMigrations(db);
		const after = await migrationStatus(db);
		if (after.pending.length > 0) {
			throw new Failure(`${after.pending.length} migrations are still to apply after the run.`);
		}
		ctx.out(
			`Applied ${before.pending.length} ${before.pending.length === 1 ? 'migration' : 'migrations'}. All ${after.onDisk.length} are applied now.`
		);
		return 0;
	}
};

/** The last lines that a client program wrote, for the message of a failure. */
export function tail(output: string, lines = 6): string {
	return output
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line !== '')
		.slice(-lines)
		.map(printable)
		.join('\n  ');
}

interface Run {
	code: number | null;
	stderr: string;
	spawnError?: Error;
}

/** Runs a client program with its output going where the caller says, and its errors collected. */
export function runTo(
	tool: Tool,
	args: readonly string[],
	env: Record<string, string>,
	stdout: number | 'inherit' | 'ignore'
): Promise<Run> {
	return new Promise((resolvePromise) => {
		const child = spawn(tool.command, [...tool.prefix, ...args], {
			env,
			stdio: ['ignore', stdout, 'pipe']
		});
		let stderr = '';
		child.stderr?.on(
			'data',
			(chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-8_192))
		);
		child.on('error', (error) => resolvePromise({ code: null, stderr, spawnError: error }));
		child.on('close', (code) => resolvePromise({ code, stderr }));
	});
}

/**
 * Runs a client program with what it writes to standard output handed on to `write`, one piece at a
 * time, and counted. Resolves with the number of bytes when it ended well.
 */
function runStreaming(
	tool: Tool,
	args: readonly string[],
	env: Record<string, string>,
	write: (chunk: Uint8Array) => Promise<void>
): Promise<Run & { bytes: number }> {
	return new Promise((resolvePromise) => {
		const child = spawn(tool.command, [...tool.prefix, ...args], {
			env,
			stdio: ['ignore', 'pipe', 'pipe']
		});
		let stderr = '';
		let bytes = 0;
		child.stderr.on(
			'data',
			(chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-8_192))
		);
		// The output is read to its end, and each piece is written before the next is taken.
		const drained = (async () => {
			for await (const chunk of child.stdout as AsyncIterable<Buffer>) {
				bytes += chunk.length;
				await write(chunk);
			}
		})().catch(() => undefined);
		child.on('error', (error) => resolvePromise({ code: null, stderr, bytes, spawnError: error }));
		child.on('close', (code) => void drained.then(() => resolvePromise({ code, stderr, bytes })));
	});
}

/**
 * Writes the entry of an export or a restore that is done. It is written after the work, and into the
 * live database, so that a dump does not hold the entry of its own making. When it cannot be written
 * the work stays as it is, and the operator is told in words that the trail has a gap, with a status
 * that a script sees.
 */
async function recordCompleted(
	ctx: Context,
	action: 'cli.db.export' | 'cli.db.restore',
	done: string,
	detail: Record<string, string | number>
): Promise<void> {
	try {
		await recordAudit(ctx.db(), {
			actorId: null,
			action,
			detail: { ...via(ctx), ...detail }
		});
	} catch (error) {
		throw new Failure(
			`${done}, but its audit entry ${action} could not be written (${printable(describeError(error))}). The audit log has no record of it; note it down yourself.`
		);
	}
}

const sensitivity =
	'The dump holds email addresses and hashed tokens: keep it as private as the database itself.';

export const dbExport: Command = {
	path: ['db', 'export'],
	summary: 'Write the database as plain SQL.',
	usage: '[--out <file>] [--schema-only | --data-only] [--force]',
	description: [
		'Writes the whole database through pg_dump as plain SQL, to a file or, without --out, to standard',
		'output (which must not be a terminal). The dump has no owners and no privileges and includes',
		'the table of migrations, so it restores into an empty database on another machine with',
		'`teach db restore`, and that database knows what has been applied. Redis holds nothing that',
		'is in it, and nothing of Redis is.',
		'',
		'THE DUMP IS SENSITIVE: it holds email addresses, hashed invitation tokens, hashed address',
		'identifiers and the whole audit log. A file is made with mode 0600, and an existing file is',
		'never overwritten unless --force is given. Keep the dump as private as the database.',
		'Each export is written to the audit log (cli.db.export, with the mode and the size, never the path)',
		'when it is complete, so the dump itself does not hold it; if that write fails the dump stays and the',
		'command exits with status 1.',
		'',
		'pg_dump must be version 18 or newer, as the server is. If it is not installed here, set PG_DUMP to',
		'a command that runs it where it can reach the database, for example:',
		'  PG_DUMP="docker compose exec -T -e PGPASSWORD postgres pg_dump" teach db export --out dump.sql',
		'It is given the usual options, the connection as options, and the password in PGPASSWORD.'
	].join('\n'),
	options: {
		out: {
			type: 'string',
			value: 'file',
			description: 'Write to this file (mode 0600) and not to standard output.'
		},
		'schema-only': { type: 'boolean', description: 'Only the definitions of the tables, no rows.' },
		'data-only': { type: 'boolean', description: 'Only the rows, no definitions.' },
		force: {
			type: 'boolean',
			description: 'Replace --out if it exists. Without it an existing file is never touched.'
		}
	},
	positionals: [],
	env: ['DATABASE_URL'],
	async run(ctx, { values }) {
		const schemaOnly = flag(values, 'schema-only');
		const dataOnly = flag(values, 'data-only');
		if (schemaOnly && dataOnly)
			throw new UsageError('--schema-only and --data-only exclude each other.');
		const out = text(values, 'out');
		const force = flag(values, 'force');
		if (force && out === undefined) throw new UsageError('--force goes with --out.');
		if (out === undefined && ctx.stdoutIsTerminal) {
			throw new UsageError(
				'standard output is a terminal, and a SQL dump does not belong there. Use --out <file>, or redirect the output.'
			);
		}

		const tool = toolFor(ctx.processEnv, 'pg_dump', 'PG_DUMP');
		const connection = connectionOf(declared(ctx.env.DATABASE_URL, 'DATABASE_URL'));
		const env = connectionEnvironment(connection, ctx.processEnv);

		const client = await clientMajor(tool, env);
		const server = await serverMajorVersion(ctx.db()).catch((error: unknown) => {
			throw new Failure(
				`The database could not be asked for its version (${printable(describeError(error))}).`
			);
		});
		if (client < server) {
			throw new Failure(
				`pg_dump is version ${client} and the database is version ${server}; pg_dump cannot dump a newer server. ${toolHint(tool)}`
			);
		}

		const options = [
			'--format=plain',
			'--no-owner',
			'--no-privileges',
			'--no-tablespaces',
			'--encoding=UTF8',
			...(schemaOnly ? ['--schema-only'] : []),
			...(dataOnly ? ['--data-only'] : []),
			...connectionOptions(connection)
		];

		const mode = schemaOnly ? 'schema-only' : dataOnly ? 'data-only' : 'full';

		if (out === undefined) {
			const result = await runStreaming(tool, options, env, (chunk) => ctx.outBytes(chunk));
			if (result.spawnError !== undefined || result.code !== 0) {
				throw new Failure(`pg_dump failed.\n  ${tail(result.stderr)}`);
			}
			ctx.err(sensitivity);
			await recordCompleted(ctx, 'cli.db.export', 'The dump was written to standard output', {
				mode,
				bytes: result.bytes
			});
			return 0;
		}

		const target = resolve(out);
		// An existing file is never opened for writing: it is made with `wx`, or, with --force, a new
		// file takes its place when the dump is complete. Either way the new file has mode 0600 from the start.
		const written = force
			? join(dirname(target), `.${basename(target)}.${randomBytes(6).toString('hex')}.tmp`)
			: target;
		let descriptor: number;
		try {
			descriptor = openSync(written, 'wx', 0o600);
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			if (code === 'EEXIST') {
				throw new Failure(
					`${printable(out)} exists already. Nothing was written; use --force to replace it.`
				);
			}
			if (code === 'ENOENT')
				throw new Failure(`The directory of ${printable(out)} does not exist.`);
			throw new Failure(
				`${printable(out)} cannot be written (${printable(describeError(error))}).`
			);
		}
		let finished = false;
		let bytes: number;
		try {
			const result = await runTo(tool, options, env, descriptor);
			if (result.spawnError !== undefined || result.code !== 0) {
				throw new Failure(`pg_dump failed. No file was kept.\n  ${tail(result.stderr)}`);
			}
			bytes = fstatSync(descriptor).size;
			closeSync(descriptor);
			descriptor = -1;
			if (force) renameSync(written, target);
			finished = true;
		} finally {
			if (descriptor !== -1) closeSync(descriptor);
			// A dump that did not complete is no dump.
			if (!finished) {
				try {
					unlinkSync(written);
				} catch {
					// Gone already.
				}
			}
		}

		ctx.err(`Wrote ${bytes} bytes to ${printable(out)} with mode 0600.`);
		ctx.err(sensitivity);
		// The file is closed and in place; only now does the live database learn of it.
		await recordCompleted(ctx, 'cli.db.export', `The dump was written to ${printable(out)}`, {
			mode,
			bytes
		});
		return 0;
	}
};

export const dbRestore: Command = {
	path: ['db', 'restore'],
	summary: 'Load a SQL dump into an empty database.',
	usage: '<file.sql> [--yes]',
	description: [
		'Loads a dump that `teach db export` made into the database of DATABASE_URL, with psql, in one',
		'transaction that stops at the first error: either all of it is loaded or none. The database must',
		'be empty, as `create database` leaves it: not one table, view or sequence, and no schema but',
		'public. A database that holds anything is refused, and there is no option that changes that.',
		'',
		'The restore is written to the audit log of the restored database (cli.db.restore, with the size of the',
		'file and the number of tables) after it has committed; if that write fails the data stays and the',
		'command exits with status 1.',
		'',
		'This is for moving to another machine and for the restore drill. Start the web app only after,',
		'and run `teach db migrate` if the dump is from an older release. Redis is not restored; people',
		'sign in again.',
		'',
		'psql must be version 18 or newer. If it is not installed here, set PSQL to a command that runs',
		'it where it can reach the database, for example:',
		'  PSQL="docker compose exec -T -e PGPASSWORD postgres psql" teach db restore dump.sql --yes',
		'(the file is read by psql, so a command that runs elsewhere needs the file there).'
	].join('\n'),
	options: { yes: yesOption },
	positionals: ['file'],
	env: ['DATABASE_URL'],
	async run(ctx, { values, positionals }) {
		const file = positionals[0] ?? '';
		const path = resolve(file);
		let size: number;
		try {
			const stats = statSync(path);
			if (!stats.isFile()) throw new Failure(`${printable(file)} is not a file.`);
			size = stats.size;
		} catch (error) {
			if (error instanceof Failure) throw error;
			throw new Failure(`${printable(file)} cannot be read (${printable(describeError(error))}).`);
		}

		const tool = toolFor(ctx.processEnv, 'psql', 'PSQL');
		const connection = connectionOf(declared(ctx.env.DATABASE_URL, 'DATABASE_URL'));
		const env = connectionEnvironment(connection, ctx.processEnv);

		// The database is looked at before the program is: a database that is not empty is refused
		// without running anything.
		const contents = await databaseContents(ctx.db()).catch((error: unknown) => {
			throw new Failure(
				`The database could not be looked at (${printable(describeError(error))}).`
			);
		});
		if (contents.relations.length > 0 || contents.schemas.length > 0) {
			const found = [
				...contents.relations.slice(0, 3),
				...contents.schemas.slice(0, 2).map((name) => `schema ${name}`)
			];
			throw new Failure(
				`The database ${connection.database} is not empty (it has ${found.map(printable).join(', ')}${contents.relations.length > 3 ? ', ...' : ''}). A restore goes only into an empty database; there is no way to override this. Make one, for example \`createdb\`, and point DATABASE_URL at it.`
			);
		}

		const client = await clientMajor(tool, env);
		const header = /^-- Dumped by pg_dump version (\d+)/m.exec(
			readFileSync(path, { encoding: 'utf8', flag: 'r' }).slice(0, 4_096)
		);
		const made = header === null ? undefined : Number(header[1]);
		if (made !== undefined && client < made) {
			throw new Failure(
				`psql is version ${client} and the dump was made by pg_dump ${made}; psql may not read it. ${toolHint(tool)}`
			);
		}

		await confirmChange(
			ctx,
			[
				`load ${printable(file)} (${size} bytes) into the empty database ${connection.database} on ${connection.host}:${connection.port}`,
				'run it in one transaction that stops at the first error, so that a failure leaves the database as empty as it is now'
			],
			{ yes: flag(values, 'yes') }
		);

		const result = await runTo(
			tool,
			[
				'--no-psqlrc',
				'--quiet',
				'--single-transaction',
				'--set=ON_ERROR_STOP=1',
				`--file=${path}`,
				...connectionOptions(connection)
			],
			env,
			'ignore'
		);
		if (result.spawnError !== undefined || result.code !== 0) {
			throw new Failure(
				`psql failed, and the transaction was rolled back: nothing was loaded.\n  ${tail(result.stderr)}`
			);
		}

		const after = await databaseContents(ctx.db());
		const tables = await countTables(ctx.db());
		const migrations = await migrationStatus(ctx.db());
		ctx.out(
			`Loaded ${printable(file)}: ${tables} tables (${after.relations.length} with the views and sequences); ${migrations.applied} migrations recorded.`
		);
		if (migrations.pending.length > 0) {
			ctx.out(
				`${migrations.pending.length} migrations of this release are still to apply: run \`teach db migrate\`.`
			);
		}
		// The load has committed; the entry goes into the database that it made, as its only new row.
		await recordCompleted(ctx, 'cli.db.restore', `${printable(file)} was loaded`, {
			bytes: size,
			tables
		});
		return 0;
	}
};
