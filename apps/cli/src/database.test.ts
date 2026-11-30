import {
	chmodSync,
	existsSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInvitation, databaseContents, recordAudit, schema } from '@teach/db';
import { migrationsFolder } from '@teach/db/migrate';
import { createHarness, uniqueEmail, type Harness } from './testing';

/** How many migrations the folder holds: the tests do not name a number that the next migration changes. */
const migrationCount = (
	JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as {
		entries: unknown[];
	}
).entries.length;

const directory = mkdtempSync(join(tmpdir(), 'teach-db-'));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

let counter = 0;
const path = (name: string) => join(directory, `${++counter}-${name}`);

/** A program that records how it was called and then runs the real one; its first argument may be a prefix word. */
function recorder(real: string): { command: string; log: string } {
	const log = path('calls.log');
	const script = path(`${real}-recorder.sh`);
	writeFileSync(
		script,
		`#!/bin/sh\n{ printf 'CALL'; for a in "$@"; do printf ' [%s]' "$a"; done; printf ' PGPASSWORD=%s\\n' "\${PGPASSWORD:+set}"; } >> '${log}'\nif [ "$1" = "--wrapped" ]; then shift; fi\nexec ${real} "$@"\n`
	);
	chmodSync(script, 0o755);
	return { command: script, log };
}

/** A program that says it is a version and fails when it is asked to do anything. */
function pretending(version: string, output = ''): string {
	const script = path('pretender.sh');
	writeFileSync(
		script,
		`#!/bin/sh\nif [ "$1" = "--version" ]; then echo "pg_dump (PostgreSQL) ${version}"; exit 0; fi\n${output}\nexit 1\n`
	);
	chmodSync(script, 0o755);
	return script;
}

const modeOf = (file: string) => statSync(file).mode & 0o777;

/** The audit entries of one action, or of all of them. */
const auditRows = (h: Harness, action?: string) =>
	h.database.pool.query<{
		action: string;
		actor_id: string | null;
		entity_id: string | null;
		detail: Record<string, unknown>;
	}>(
		`select action, actor_id, entity_id, detail from audit_log ${action === undefined ? '' : 'where action = $1'} order by id`,
		action === undefined ? [] : [action]
	);
const auditActions = async (h: Harness) =>
	(await auditRows(h)).rows.map((row) => row.action).sort();

/** A rule of the database that refuses to write the entry of `action`, as a full disk or a lost right would. */
const refuseAudit = (h: Harness, action: string) =>
	h.database.pool.query(`
		create function refuse_${action.replaceAll('.', '_')}() returns trigger language plpgsql as $$
		begin raise exception 'the audit log is not writable'; end $$;
		create trigger refuse_${action.replaceAll('.', '_')} before insert on audit_log
			for each row when (new.action = '${action}') execute function refuse_${action.replaceAll('.', '_')}();`);

describe('teach db migrate', () => {
	it('applies what is missing in a fresh database, after saying what it will do, and then has nothing to do', async () => {
		const fresh = await createHarness({ migrate: false });
		try {
			const refused = await fresh.run(['db', 'migrate']);
			expect(refused.status).toBe(1);
			expect(refused.err).toMatch(
				new RegExp(`apply ${migrationCount} migrations to the database: 0000_`)
			);
			expect(refused.err).toContain('no terminal to confirm on');
			expect((await databaseContents(fresh.db)).relations).toEqual([]);

			const { status, out } = await fresh.run(['db', 'migrate', '--yes']);
			expect(status).toBe(0);
			expect(out).toBe(
				`Applied ${migrationCount} migrations. All ${migrationCount} are applied now.\n`
			);
			expect((await databaseContents(fresh.db)).relations).toContain('public.user');

			const again = await fresh.run(['db', 'migrate']);
			expect(again.status).toBe(0);
			expect(again.out).toBe(`Nothing to apply: all ${migrationCount} migrations are applied.\n`);
			expect(again.err).toBe('');
		} finally {
			await fresh.cleanup();
		}
	});

	it('asks on a terminal, and leaves a database that belongs to a newer release alone', async () => {
		const fresh = await createHarness({ migrate: false });
		try {
			const declined = await fresh.run(['db', 'migrate'], { interactive: true, answers: ['n'] });
			expect(declined.status).toBe(1);
			expect((await databaseContents(fresh.db)).relations).toEqual([]);
			const accepted = await fresh.run(['db', 'migrate'], { interactive: true, answers: ['y'] });
			expect(accepted.status).toBe(0);

			await fresh.database.pool.query(
				"insert into drizzle.__drizzle_migrations (hash, created_at) values ('later', 9999999999999)"
			);
			const ahead = await fresh.run(['db', 'migrate', '--yes']);
			expect(ahead.status).toBe(1);
			expect(ahead.err).toContain('belongs to a newer release');
		} finally {
			await fresh.cleanup();
		}
	});
});

describe('teach db export', () => {
	let h: Harness;
	let sessionToken: string;
	let adminEmail: string;

	beforeAll(async () => {
		h = await createHarness();
		const admin = await h.person({ role: 'admin', name: 'Dump Admin' });
		adminEmail = admin.email;
		await h.person({ name: 'Dump Member' });
		await createInvitation(
			h.db,
			{ email: uniqueEmail('open'), role: 'member' },
			{ id: admin.id },
			new Date()
		);
		await recordAudit(h.db, {
			actorId: admin.id,
			action: 'test.dump',
			detail: { note: 'in the dump' }
		});
		// A session lives in Redis only.
		sessionToken = await h.probe.signIn(admin.id);
	});
	afterAll(() => h.cleanup());

	it('writes the database as plain SQL to a file with mode 0600, and says that the dump is sensitive', async () => {
		const file = path('dump.sql');
		const { status, out, err } = await h.run(['db', 'export', '--out', file]);

		expect(err).toMatch(/Wrote \d+ bytes to .*dump\.sql with mode 0600\./);
		expect(err).toContain('keep it as private as the database itself');
		expect(status).toBe(0);
		expect(out).toBe('');
		expect(modeOf(file)).toBe(0o600);

		const sql = readFileSync(file, 'utf8');
		expect(sql).toContain('-- Dumped by pg_dump version 18');
		expect(sql).toContain('CREATE TABLE public."user"');
		expect(sql).toContain('CREATE TABLE drizzle.__drizzle_migrations');
		expect(sql).toContain(adminEmail);
		expect(sql).toContain('test.dump');
		// Plain SQL that restores anywhere: no owners and no privileges.
		expect(sql).not.toMatch(/OWNER TO/);
		expect(sql).not.toMatch(/^(GRANT|REVOKE) /m);
		// Redis holds the session; the dump does not.
		expect(sql).not.toContain(sessionToken);
		expect(sql).not.toContain(h.keyPrefix);
	});

	it('is 0600 whatever the umask is', async () => {
		const before = process.umask(0);
		try {
			const file = path('open-umask.sql');
			expect((await h.run(['db', 'export', '--out', file])).status).toBe(0);
			expect(modeOf(file)).toBe(0o600);
		} finally {
			process.umask(before);
		}
	});

	it('never overwrites a file that exists, unless --force, and then makes it 0600', async () => {
		const file = path('existing.sql');
		writeFileSync(file, 'precious', { mode: 0o644 });
		chmodSync(file, 0o644);

		const refused = await h.run(['db', 'export', '--out', file]);
		expect(refused.status).toBe(1);
		expect(refused.err).toContain('exists already');
		expect(refused.err).toContain('--force');
		expect(readFileSync(file, 'utf8')).toBe('precious');
		expect(modeOf(file)).toBe(0o644);

		const forced = await h.run(['db', 'export', '--out', file, '--force']);
		expect(forced.status).toBe(0);
		expect(readFileSync(file, 'utf8')).toContain('CREATE TABLE public."user"');
		expect(modeOf(file)).toBe(0o600);
		expect(readdirSync(directory).filter((name) => name.endsWith('.tmp'))).toEqual([]);
	});

	it('writes only the definitions with --schema-only, and only the rows with --data-only', async () => {
		const definitions = path('schema.sql');
		const rows = path('data.sql');
		expect((await h.run(['db', 'export', '--out', definitions, '--schema-only'])).status).toBe(0);
		expect((await h.run(['db', 'export', '--out', rows, '--data-only'])).status).toBe(0);

		const schemaSql = readFileSync(definitions, 'utf8');
		expect(schemaSql).toContain('CREATE TABLE public."user"');
		expect(schemaSql).not.toContain('COPY public."user"');
		expect(schemaSql).not.toContain(adminEmail);

		const dataSql = readFileSync(rows, 'utf8');
		expect(dataSql).toContain('COPY public."user"');
		expect(dataSql).toContain(adminEmail);
		expect(dataSql).not.toContain('CREATE TABLE');
	});

	it('is a usage error for options that do not go together, and for a terminal as the target', async () => {
		for (const argv of [
			['db', 'export', '--schema-only', '--data-only', '--out', path('x.sql')],
			['db', 'export', '--force']
		]) {
			expect((await h.run(argv)).status, argv.join(' ')).toBe(2);
		}
		const terminal = await h.run(['db', 'export'], { stdoutIsTerminal: true });
		expect(terminal.status).toBe(2);
		expect(terminal.err).toContain('does not belong there');
	});

	it('fails when the directory of the file does not exist, and leaves nothing', async () => {
		const file = join(directory, 'missing', 'dump.sql');
		const { status, err } = await h.run(['db', 'export', '--out', file]);
		expect(status).toBe(1);
		expect(err).toContain('does not exist');
		expect(existsSync(file)).toBe(false);
	});

	it('says what to do when pg_dump is not installed, and writes no file', async () => {
		const file = path('nothing.sql');
		const { status, err } = await h.run(['db', 'export', '--out', file], {
			env: { PG_DUMP: '/nonexistent/bin/pg_dump' }
		});
		expect(status).toBe(1);
		expect(err).toContain('pg_dump could not be run');
		expect(err).toContain('postgresql-client-18');
		expect(err).toContain('PG_DUMP');
		expect(err).toContain('docker compose exec -T');
		expect(existsSync(file)).toBe(false);
	});

	it('says so when pg_dump is older than the server, and writes no file', async () => {
		const file = path('old.sql');
		const { status, err } = await h.run(['db', 'export', '--out', file], {
			env: { PG_DUMP: pretending('14.5') }
		});
		expect(status).toBe(1);
		expect(err).toContain('pg_dump is version 14 and the database is version 18');
		expect(err).toContain('PG_DUMP');
		expect(existsSync(file)).toBe(false);
	});

	it('runs the command in PG_DUMP, with the words before it first, and keeps the password off the command line', async () => {
		const { command, log } = recorder('pg_dump');
		const file = path('wrapped.sql');
		const { status } = await h.run(['db', 'export', '--out', file], {
			env: { PG_DUMP: `${command} --wrapped` }
		});
		expect(status).toBe(0);
		expect(readFileSync(file, 'utf8')).toContain('CREATE TABLE public."user"');

		const calls = readFileSync(log, 'utf8').trim().split('\n');
		expect(calls[0]).toContain('[--wrapped] [--version]');
		const dump = calls.at(-1) ?? '';
		for (const option of ['--format=plain', '--no-owner', '--no-privileges', '--no-password']) {
			expect(dump, option).toContain(`[${option}]`);
		}
		for (const option of ['--host=', '--port=', '--username=', '--dbname=']) {
			expect(dump, option).toContain(`[${option}`);
		}
		expect(dump).toContain('PGPASSWORD=set');
		expect(dump).not.toContain('://');
		expect(dump).not.toMatch(/\[--dbname=[^\]]*:[^\]]*@/);
	});

	it('keeps no file of a dump that failed on the way, and does not touch the file it was to replace', async () => {
		const file = path('failing.sql');
		const partial = pretending('18.7', "echo 'partial dump'");
		const failed = await h.run(['db', 'export', '--out', file], { env: { PG_DUMP: partial } });
		expect(failed.status).toBe(1);
		expect(failed.err).toContain('pg_dump failed. No file was kept.');
		expect(existsSync(file)).toBe(false);

		writeFileSync(file, 'precious');
		const forced = await h.run(['db', 'export', '--out', file, '--force'], {
			env: { PG_DUMP: partial }
		});
		expect(forced.status).toBe(1);
		expect(readFileSync(file, 'utf8')).toBe('precious');
		expect(readdirSync(directory).filter((name) => name.endsWith('.tmp'))).toEqual([]);
	});
});

describe('the audit of an export', () => {
	let h: Harness;

	beforeAll(async () => {
		h = await createHarness();
		await h.person({ role: 'admin', name: 'Audited Admin' });
	});
	afterAll(() => h.cleanup());

	const exports = async () => (await auditRows(h, 'cli.db.export')).rows;

	it('writes the entry after the dump is done, with the mode and the size, and the dump does not hold it', async () => {
		const file = path('audited.sql');
		const before = (await exports()).length;

		const { status } = await h.run(['db', 'export', '--out', file]);

		expect(status).toBe(0);
		const written = await exports();
		expect(written).toHaveLength(before + 1);
		expect(written.at(-1)).toMatchObject({
			actor_id: null,
			entity_id: null,
			detail: { via: 'cli', operator: 'test-operator', mode: 'full', bytes: statSync(file).size }
		});
		// The dump was taken before the entry existed.
		expect(readFileSync(file, 'utf8').split('cli.db.export')).toHaveLength(before + 1);
		// Never the path, and nothing of the content.
		const log = JSON.stringify(await auditRows(h));
		expect(log).not.toContain(file);
		expect(log).not.toContain(directory);
	});

	it.each([
		['--schema-only', 'schema-only'],
		['--data-only', 'data-only']
	])('says the mode of the dump, %s', async (option, mode) => {
		const file = path(`${mode}.sql`);
		expect((await h.run(['db', 'export', '--out', file, option])).status).toBe(0);
		expect((await exports()).at(-1)?.detail).toMatchObject({ mode, bytes: statSync(file).size });
	});

	it('writes it when the dump replaces a file with --force', async () => {
		const file = path('replaced.sql');
		writeFileSync(file, 'old');
		const before = (await exports()).length;
		expect((await h.run(['db', 'export', '--out', file, '--force'])).status).toBe(0);
		expect(await exports()).toHaveLength(before + 1);
	});

	it('writes it for a dump to standard output, with the number of bytes that were written', async () => {
		const before = (await exports()).length;

		const { status, bytes, err } = await h.run(['db', 'export', '--data-only']);

		expect(status).toBe(0);
		expect(bytes.toString('utf8')).toContain('COPY public."user"');
		// The entries of the exports before are in the dump, and the entry of this one is not.
		expect(bytes.toString('utf8').split('cli.db.export')).toHaveLength(before + 1);
		expect(err).toContain('keep it as private as the database itself');
		const written = await exports();
		expect(written).toHaveLength(before + 1);
		expect(written.at(-1)?.detail).toMatchObject({
			via: 'cli',
			mode: 'data-only',
			bytes: bytes.length
		});
	});

	it('writes none for a dump that failed, or was refused', async () => {
		const before = (await exports()).length;
		const file = path('failed.sql');
		const failed = await h.run(['db', 'export', '--out', file], {
			env: { PG_DUMP: pretending('18.7', "echo 'partial dump'") }
		});
		expect(failed.status).toBe(1);
		const existing = path('existing-audited.sql');
		writeFileSync(existing, 'precious');
		expect((await h.run(['db', 'export', '--out', existing])).status).toBe(1);
		expect((await h.run(['db', 'export', '--schema-only', '--data-only'])).status).toBe(2);
		expect(await exports()).toHaveLength(before);
	});

	describe('when the entry cannot be written', () => {
		let broken: Harness;

		beforeAll(async () => {
			broken = await createHarness();
			await broken.person();
			await refuseAudit(broken, 'cli.db.export');
		});
		afterAll(() => broken.cleanup());

		it('keeps the dump, says in words that the trail has a gap, and exits with 1', async () => {
			const file = path('kept.sql');

			const { status, err, out } = await broken.run(['db', 'export', '--out', file]);

			expect(status).toBe(1);
			expect(out).toBe('');
			expect(err).toContain(`The dump was written to ${file}`);
			expect(err).toContain('its audit entry cli.db.export could not be written');
			expect(err).toContain('The audit log has no record of it');
			// The dump is complete and private.
			expect(modeOf(file)).toBe(0o600);
			expect(readFileSync(file, 'utf8')).toContain('CREATE TABLE public."user"');
			expect((await auditRows(broken, 'cli.db.export')).rows).toEqual([]);
		});

		it('keeps what was written to standard output, and exits with 1 as well', async () => {
			const { status, err, bytes } = await broken.run(['db', 'export']);
			expect(status).toBe(1);
			expect(err).toContain('The dump was written to standard output');
			expect(err).toContain('The audit log has no record of it');
			expect(bytes.toString('utf8')).toContain('CREATE TABLE public."user"');
		});

		it('keeps the file that a forced export put in place', async () => {
			const file = path('kept-forced.sql');
			writeFileSync(file, 'old');
			const { status } = await broken.run(['db', 'export', '--out', file, '--force']);
			expect(status).toBe(1);
			expect(readFileSync(file, 'utf8')).toContain('CREATE TABLE public."user"');
			expect(modeOf(file)).toBe(0o600);
		});
	});
});

describe('teach db restore', () => {
	let source: Harness;
	let target: Harness;
	let dump: string;
	let adminEmail: string;
	/** What the source held when the dump was taken, before the entry of the export itself. */
	let dumped: { counts: Record<string, number>; actions: string[] };

	/** The tables of the public and drizzle schemas, with the number of rows of each. */
	async function rowCounts(h: Harness): Promise<Record<string, number>> {
		const { rows } = await h.database.pool.query<{ schema: string; name: string }>(
			"select schemaname as schema, tablename as name from pg_tables where schemaname in ('public', 'drizzle') order by 1, 2"
		);
		const counts: Record<string, number> = {};
		for (const { schema: owner, name } of rows) {
			const result = await h.database.pool.query<{ count: string }>(
				`select count(*) from "${owner}"."${name}"`
			);
			counts[`${owner}.${name}`] = Number(result.rows[0]?.count);
		}
		return counts;
	}

	beforeAll(async () => {
		source = await createHarness();
		const admin = await source.person({ role: 'admin', name: 'Moved Admin' });
		adminEmail = admin.email;
		await source.person({ name: 'Moved Member' });
		await source.person({ name: 'Another Member' });
		await createInvitation(
			source.db,
			{ email: uniqueEmail('moved'), role: 'admin' },
			{ id: admin.id },
			new Date()
		);
		await source.db.insert(schema.passkey).values({
			userId: admin.id,
			credentialID: 'moved-credential',
			publicKey: 'public-key',
			counter: 4,
			deviceType: 'singleDevice',
			backedUp: false
		});
		await recordAudit(source.db, { actorId: admin.id, action: 'test.moved', detail: { n: 1 } });
		dump = path('moved.sql');
		dumped = { counts: await rowCounts(source), actions: await auditActions(source) };
		const exported = await source.run(['db', 'export', '--out', dump]);
		expect(exported.status).toBe(0);
	});
	afterAll(async () => {
		await source.cleanup();
	});

	it('loads a dump into an empty database: the same tables, the same number of rows in each, and the same migrations', async () => {
		target = await createHarness({ migrate: false });
		try {
			expect(await databaseContents(target.db)).toEqual({ relations: [], schemas: [] });

			const { status, out, err } = await target.run(['db', 'restore', dump, '--yes']);

			expect(err).toContain('into the empty database');
			expect(err).toContain('one transaction');
			expect(status).toBe(0);
			expect(out).toMatch(
				new RegExp(
					String.raw`Loaded .*moved\.sql: \d+ tables \(\d+ with the views and sequences\); ${migrationCount} migrations recorded\.\n$`
				)
			);

			// The same rows as the source had when it was dumped, and one more in the audit log: the
			// entry of the restore itself, which is the only row that it added.
			const after = await rowCounts(target);
			expect(after).toEqual({
				...dumped.counts,
				'public.audit_log': (dumped.counts['public.audit_log'] ?? 0) + 1
			});
			expect(await auditActions(target)).toEqual([...dumped.actions, 'cli.db.restore'].sort());
			const [entry] = (await auditRows(target, 'cli.db.restore')).rows;
			expect(entry).toMatchObject({
				actor_id: null,
				entity_id: null,
				detail: {
					via: 'cli',
					operator: 'test-operator',
					bytes: statSync(dump).size,
					tables: expect.any(Number) as number
				}
			});
			// Never the path, the password or any content of the dump.
			expect(JSON.stringify(entry)).not.toContain(dump);
			expect(JSON.stringify(entry)).not.toContain(adminEmail);
			// The rules of the audit log came with the dump and hold in the restored database.
			await expect(
				target.database.pool.query("update audit_log set action = 'changed'")
			).rejects.toThrow();
			await expect(target.database.pool.query('delete from audit_log')).rejects.toThrow();
			await expect(target.database.pool.query('truncate audit_log')).rejects.toThrow();
			expect(Object.keys(after)).toEqual(
				expect.arrayContaining([
					'public.user',
					'public.invitation',
					'public.audit_log',
					'public.passkey',
					'drizzle.__drizzle_migrations'
				])
			);
			expect(after['public.user']).toBe(3);
			expect(after['public.passkey']).toBe(1);

			// The migrations table is equal, row for row, so the restored database knows it is migrated.
			const migrations = (h: Harness) =>
				h.database.pool.query(
					'select hash, created_at from drizzle.__drizzle_migrations order by id'
				);
			expect((await migrations(target)).rows).toEqual((await migrations(source)).rows);

			// And the data is the data.
			const emails = async (h: Harness) =>
				(await h.database.pool.query<{ email: string }>('select email from "user" order by email'))
					.rows;
			expect(await emails(target)).toEqual(await emails(source));
			expect((await emails(target)).map((row) => row.email)).toContain(adminEmail);

			// A database that restored is one the commands call migrated.
			const status2 = await target.run(['db', 'migrate']);
			expect(status2.out).toBe(`Nothing to apply: all ${migrationCount} migrations are applied.\n`);
			expect((await target.run(['status'])).out).toMatch(
				new RegExp(`Migrations\\s+ok\\s+${migrationCount} applied, ${migrationCount} on disk`)
			);
		} finally {
			await target.cleanup();
		}
	});

	describe('into a database that is not empty', () => {
		const stray = async (prepare: (h: Harness) => Promise<void>, mentions: RegExp) => {
			const occupied = await createHarness({ migrate: false });
			try {
				await prepare(occupied);
				const before = await databaseContents(occupied.db);
				const { command, log } = recorder('psql');

				const { status, out, err } = await occupied.run(['db', 'restore', dump, '--yes'], {
					env: { PSQL: command }
				});

				expect(status).toBe(1);
				expect(out).toBe('');
				expect(err).toContain('is not empty');
				expect(err).toMatch(mentions);
				expect(err).toContain('no way to override this');
				// psql did not even start, and nothing in the database changed.
				expect(existsSync(log)).toBe(false);
				expect(await databaseContents(occupied.db)).toEqual(before);
			} finally {
				await occupied.cleanup();
			}
		};

		it('refuses a database that has a table', () =>
			stray(
				(h) => h.database.pool.query('create table stray (id int)').then(() => undefined),
				/public\.stray/
			));

		it('refuses a database that was migrated, such as the one it was taken from', async () => {
			const { status, err } = await source.run(['db', 'restore', dump, '--yes']);
			expect(status).toBe(1);
			expect(err).toContain('is not empty');
			expect(err).toContain('drizzle.__drizzle_migrations');
			expect(err).toContain(', ...)');
		});

		it('refuses a database that has only a view, or only a schema of its own', async () => {
			await stray(
				(h) => h.database.pool.query('create view seen as select 1 as one').then(() => undefined),
				/public\.seen/
			);
			await stray(
				(h) => h.database.pool.query('create schema drizzle').then(() => undefined),
				/schema drizzle/
			);
		});

		it('has no option that turns the check off', async () => {
			for (const option of ['--force', '--clean', '--no-check', '--yes-really']) {
				const { status } = await source.run(['db', 'restore', dump, '--yes', option]);
				expect(status, option).toBe(2);
			}
		});
	});

	it('loads all of the dump or none of it: an error in the middle leaves the database empty', async () => {
		const target2 = await createHarness({ migrate: false });
		try {
			const broken = path('broken.sql');
			writeFileSync(broken, `${readFileSync(dump, 'utf8')}\nSELECT 1/0;\n`);
			const { status, err } = await target2.run(['db', 'restore', broken, '--yes']);
			expect(status).toBe(1);
			expect(err).toContain('the transaction was rolled back: nothing was loaded');
			expect(err).toContain('division by zero');
			expect(await databaseContents(target2.db)).toEqual({ relations: [], schemas: [] });
		} finally {
			await target2.cleanup();
		}
	});

	it('changes nothing without a confirmation', async () => {
		const target2 = await createHarness({ migrate: false });
		try {
			const unconfirmed = await target2.run(['db', 'restore', dump]);
			expect(unconfirmed.status).toBe(1);
			expect(unconfirmed.err).toContain('no terminal to confirm on');
			const declined = await target2.run(['db', 'restore', dump], {
				interactive: true,
				answers: ['']
			});
			expect(declined.status).toBe(1);
			expect(await databaseContents(target2.db)).toEqual({ relations: [], schemas: [] });
			const accepted = await target2.run(['db', 'restore', dump], {
				interactive: true,
				answers: ['y']
			});
			expect(accepted.status).toBe(0);
		} finally {
			await target2.cleanup();
		}
	});

	it('refuses a file that is not there, a directory, and a missing file name', async () => {
		const target2 = await createHarness({ migrate: false });
		try {
			const missing = await target2.run(['db', 'restore', path('none.sql'), '--yes']);
			expect(missing.status).toBe(1);
			expect(missing.err).toContain('cannot be read');
			const folder = await target2.run(['db', 'restore', directory, '--yes']);
			expect(folder.status).toBe(1);
			expect(folder.err).toContain('is not a file');
			expect((await target2.run(['db', 'restore', '--yes'])).status).toBe(2);
		} finally {
			await target2.cleanup();
		}
	});

	it('keeps what it loaded, says in words that the trail has a gap, and exits with 1, when its entry cannot be written', async () => {
		const marked = await createHarness();
		const empty = await createHarness({ migrate: false });
		try {
			await marked.person();
			// The rule that refuses the entry is part of the dump, so it is in the database that is restored.
			await refuseAudit(marked, 'cli.db.restore');
			const file = path('marked.sql');
			const dumpedRows = await rowCounts(marked);
			expect((await marked.run(['db', 'export', '--out', file])).status).toBe(0);

			const { status, out, err } = await empty.run(['db', 'restore', file, '--yes']);

			expect(status).toBe(1);
			expect(out).toMatch(/^Loaded /);
			expect(err).toContain('its audit entry cli.db.restore could not be written');
			expect(err).toContain('The audit log has no record of it');
			// The data is there, all of it, and no other row.
			expect(await rowCounts(empty)).toEqual(dumpedRows);
			expect((await auditRows(empty, 'cli.db.restore')).rows).toEqual([]);
		} finally {
			await marked.cleanup();
			await empty.cleanup();
		}
	});

	it('writes no entry for a restore that was refused, rolled back or not confirmed', async () => {
		const target2 = await createHarness({ migrate: false });
		try {
			const broken = path('broken-audited.sql');
			writeFileSync(broken, `${readFileSync(dump, 'utf8')}\nSELECT 1/0;\n`);
			expect((await target2.run(['db', 'restore', broken, '--yes'])).status).toBe(1);
			expect((await target2.run(['db', 'restore', dump])).status).toBe(1);
			expect(await databaseContents(target2.db)).toEqual({ relations: [], schemas: [] });
			// A refusal because the database is not empty adds nothing either.
			const before = await rowCounts(source);
			expect((await source.run(['db', 'restore', dump, '--yes'])).status).toBe(1);
			expect(await rowCounts(source)).toEqual(before);
		} finally {
			await target2.cleanup();
		}
	});

	it('says what to do when psql is not installed, or older than the program that made the dump', async () => {
		const target2 = await createHarness({ migrate: false });
		try {
			const absent = await target2.run(['db', 'restore', dump, '--yes'], {
				env: { PSQL: '/nonexistent/bin/psql' }
			});
			expect(absent.status).toBe(1);
			expect(absent.err).toContain('psql could not be run');
			expect(absent.err).toContain('postgresql-client-18');
			expect(absent.err).toContain('PSQL');

			const old = await target2.run(['db', 'restore', dump, '--yes'], {
				env: { PSQL: pretending('14.5') }
			});
			expect(old.status).toBe(1);
			expect(old.err).toContain('psql is version 14 and the dump was made by pg_dump 18');
			expect(await databaseContents(target2.db)).toEqual({ relations: [], schemas: [] });
		} finally {
			await target2.cleanup();
		}
	});
});
