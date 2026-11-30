import { randomBytes } from 'node:crypto';
import {
	chmodSync,
	closeSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	openSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { join } from 'node:path';
import { Failure } from '../errors';
import { connectionEnvironment, connectionOf, connectionOptions, toolFor } from '../postgres';
import { runTo, tail } from '../commands/database';
import { decryptFile, encryptFile } from './encryption';
import { measureTree, packTree, sha256, unpackTree } from './files';
import {
	compareCounts,
	parseManifest,
	type Counts,
	type CountDifference,
	type Manifest
} from './manifest';
import {
	backupName,
	backupTime,
	defaultRetention,
	selectRetained,
	type Retention
} from './retention';

export interface Queryable {
	query<R = Record<string, unknown>>(text: string): Promise<{ rows: R[] }>;
}

export interface PoolLike extends Queryable {
	connect(): Promise<Queryable & { release(): void }>;
}

export interface BackupSettings {
	databaseUrl: string;
	/** A pool on the live database. */
	pool: PoolLike;
	/** Where backups are kept. */
	dir: string;
	/** Encrypts the files of a backup; none means they are stored as they are. */
	passphrase: string | undefined;
	/** The directory of uploaded files; none means the instance has none to save. */
	storageRoot: string | undefined;
	/** The process environment, for PG_DUMP, PG_RESTORE and PATH. */
	env: Record<string, string | undefined>;
	log(line: string): void;
}

const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/** The rows of every table outside the system's schemas, by `schema.table`. */
export async function tableCounts(source: Queryable): Promise<Counts> {
	const tables = await source.query<{ schema: string; name: string }>(`
		select n.nspname as schema, c.relname as name
		from pg_class c join pg_namespace n on n.oid = c.relnamespace
		where c.relkind in ('r', 'p')
			and n.nspname not in ('pg_catalog', 'information_schema')
			and n.nspname not like 'pg\\_toast%' and n.nspname not like 'pg\\_temp%'
		order by 1, 2`);
	const counts: Counts = {};
	for (const table of tables.rows) {
		const result = await source.query<{ n: string }>(
			`select count(*)::text as n from ${quote(table.schema)}.${quote(table.name)}`
		);
		counts[`${table.schema}.${table.name}`] = Number(result.rows[0]?.n ?? 0);
	}
	return counts;
}

/** The name of the database in a URL replaced, for the scratch database of a drill. */
export function withDatabase(url: string, name: string): string {
	const parsed = new URL(url);
	parsed.pathname = `/${name}`;
	return parsed.href;
}

function ensurePrivateDirectory(path: string): void {
	mkdirSync(path, { recursive: true, mode: 0o700 });
}

async function stored(
	directory: string,
	file: string
): Promise<{ file: string; bytes: number; sha256: string }> {
	const path = join(directory, file);
	return { file, bytes: statSync(path).size, sha256: await sha256(path) };
}

/** The passphrase from BACKUP_PASSPHRASE_FILE (preferred) or BACKUP_PASSPHRASE; undefined when neither is set. */
export function passphraseFrom(env: Record<string, string | undefined>): string | undefined {
	const file = env.BACKUP_PASSPHRASE_FILE;
	if (file !== undefined && file !== '') {
		let text: string;
		try {
			text = readFileSync(file, 'utf8');
		} catch {
			throw new Failure('BACKUP_PASSPHRASE_FILE cannot be read.');
		}
		const passphrase = text.replace(/\r?\n$/, '');
		if (passphrase.length < 16)
			throw new Failure('The backup passphrase has fewer than 16 characters.');
		return passphrase;
	}
	const direct = env.BACKUP_PASSPHRASE;
	if (direct === undefined || direct === '') return undefined;
	if (direct.length < 16) throw new Failure('The backup passphrase has fewer than 16 characters.');
	return direct;
}

/** Makes the database dump and the table counts of one snapshot, into `target`. */
async function dumpDatabase(
	settings: BackupSettings,
	target: string
): Promise<{ counts: Counts; major: number }> {
	const connection = connectionOf(settings.databaseUrl);
	const tool = toolFor(settings.env, 'pg_dump', 'PG_DUMP');
	const client = await settings.pool.connect();
	try {
		// The counts and the dump are read from one snapshot, so that they agree even while people work.
		await client.query('begin isolation level repeatable read read only');
		const snapshot = await client.query<{ id: string }>('select pg_export_snapshot() as id');
		const id = snapshot.rows[0]?.id;
		if (id === undefined || !/^[0-9A-F-]+$/.test(id))
			throw new Failure('The database gave no snapshot.');
		const major = await client.query<{ v: string }>(
			"select current_setting('server_version_num') as v"
		);
		const counts = await tableCounts(client);
		const descriptor = openSync(target, 'w', 0o600);
		let result;
		try {
			result = await runTo(
				tool,
				[
					'--format=custom',
					'--no-owner',
					'--no-privileges',
					`--snapshot=${id}`,
					...connectionOptions(connection)
				],
				connectionEnvironment(connection, settings.env),
				descriptor
			);
		} finally {
			closeSync(descriptor);
		}
		if (result.spawnError !== undefined || result.code !== 0) {
			throw new Failure(`pg_dump failed.\n  ${tail(result.stderr)}`);
		}
		return { counts, major: Math.floor(Number(major.rows[0]?.v ?? 0) / 10_000) };
	} finally {
		await client.query('rollback').catch(() => undefined);
		client.release();
	}
}

/**
 * Makes one backup: a directory of the database dump, an archive of the uploaded files and a manifest
 * with the rows of every table, written under a temporary name and renamed when it is complete, so
 * that a backup that exists is whole.
 */
export async function createBackup(settings: BackupSettings, now: Date): Promise<Manifest> {
	const name = backupName(now);
	const final = join(settings.dir, name);
	if (existsSync(final)) throw new Failure(`${name} exists already; wait a second.`);
	ensurePrivateDirectory(settings.dir);
	const partial = join(settings.dir, `.${name}.partial`);
	rmSync(partial, { recursive: true, force: true });
	ensurePrivateDirectory(partial);
	const encrypted = settings.passphrase !== undefined;
	try {
		const dumpPath = join(partial, 'database.dump');
		const { counts, major } = await dumpDatabase(settings, dumpPath);
		let databaseFile = 'database.dump';
		if (settings.passphrase !== undefined) {
			await encryptFile(dumpPath, `${dumpPath}.enc`, settings.passphrase);
			rmSync(dumpPath);
			databaseFile = 'database.dump.enc';
		}

		let files: Manifest['files'] = null;
		if (settings.storageRoot !== undefined && existsSync(settings.storageRoot)) {
			const archive = join(partial, 'files.tar.gz');
			const failure = await packTree(settings.storageRoot, archive);
			if (failure !== undefined) throw new Failure(`The files could not be packed: ${failure}`);
			const tree = measureTree(settings.storageRoot);
			let fileName = 'files.tar.gz';
			if (settings.passphrase !== undefined) {
				await encryptFile(archive, `${archive}.enc`, settings.passphrase);
				rmSync(archive);
				fileName = 'files.tar.gz.enc';
			}
			files = { ...(await stored(partial, fileName)), count: tree.files, totalBytes: tree.bytes };
		} else {
			settings.log('There is no storage directory (STORAGE_ROOT), so no files were saved.');
		}

		const manifest: Manifest = {
			version: 1,
			name,
			createdAt: now.toISOString(),
			encrypted,
			postgresMajor: major,
			migrationsApplied: counts['drizzle.__drizzle_migrations'] ?? 0,
			database: { ...(await stored(partial, databaseFile)), tables: counts },
			files
		};
		writeFileSync(join(partial, 'manifest.json'), `${JSON.stringify(manifest, null, '\t')}\n`, {
			mode: 0o600
		});
		renameSync(partial, final);
		return manifest;
	} catch (error) {
		rmSync(partial, { recursive: true, force: true });
		throw error;
	}
}

/** The names of the complete backups in a directory, oldest first. */
export function listBackups(dir: string): string[] {
	if (!existsSync(dir)) return [];
	return readdirSync(dir)
		.filter(
			(name) => backupTime(name) !== undefined && existsSync(join(dir, name, 'manifest.json'))
		)
		.sort();
}

export function readManifest(dir: string, name: string): Manifest {
	const path = join(dir, name, 'manifest.json');
	if (!existsSync(path)) throw new Failure(`There is no backup ${name} in ${dir}.`);
	try {
		return parseManifest(readFileSync(path, 'utf8'));
	} catch (error) {
		throw new Failure(`The manifest of ${name} cannot be used: ${(error as Error).message}.`);
	}
}

/** The directories that fall outside the retention, which a prune would remove. */
export function backupsToRemove(dir: string, retention: Retention = defaultRetention): string[] {
	const names = listBackups(dir);
	const keep = selectRetained(names, retention);
	return names.filter((name) => !keep.has(name));
}

export function removeBackups(dir: string, names: readonly string[]): void {
	for (const name of names) {
		// Only what the listing names, which are backup directories and nothing else.
		if (backupTime(name) === undefined) continue;
		rmSync(join(dir, name), { recursive: true, force: true });
	}
}

/** Whole seconds since the newest backup was made, or undefined when there is none. */
export function newestBackupAge(dir: string, now: Date): number | undefined {
	const newest = listBackups(dir).at(-1);
	if (newest === undefined) return undefined;
	const time = readManifest(dir, newest).createdAt;
	return Math.max(0, Math.floor((now.getTime() - new Date(time).getTime()) / 1_000));
}

async function plainFile(
	settings: BackupSettings,
	manifest: Manifest,
	entry: { file: string; sha256: string },
	scratch: string
): Promise<string> {
	const path = join(settings.dir, manifest.name, entry.file);
	if (!existsSync(path)) throw new Failure(`${entry.file} is missing from ${manifest.name}.`);
	if ((await sha256(path)) !== entry.sha256) {
		throw new Failure(`${entry.file} of ${manifest.name} is damaged: its checksum does not match.`);
	}
	if (!manifest.encrypted) return path;
	if (settings.passphrase === undefined) {
		throw new Failure(
			'The backup is encrypted and there is no passphrase: set BACKUP_PASSPHRASE_FILE.'
		);
	}
	const target = join(scratch, entry.file.replace(/\.enc$/, ''));
	try {
		await decryptFile(path, target, settings.passphrase);
	} catch (error) {
		throw new Failure(`${entry.file} cannot be decrypted: ${(error as Error).message}.`);
	}
	return target;
}

export interface Restored {
	counts: Counts;
	files: { count: number; totalBytes: number } | undefined;
}

/**
 * Loads a backup into an empty database and, if given, an empty directory. The checksums are
 * checked first. `restoreInto` is the connection of the database to fill, which must be empty: that is
 * decided by the caller, who has the connection to look at it.
 */
export async function restoreBackup(
	settings: BackupSettings,
	name: string,
	target: {
		databaseUrl: string;
		storageRoot: string | undefined;
		countsOf(url: string): Promise<Counts>;
	}
): Promise<Restored> {
	const manifest = readManifest(settings.dir, name);
	ensurePrivateDirectory(settings.dir);
	const scratch = mkdtempSync(join(settings.dir, '.restore-'));
	chmodSync(scratch, 0o700);
	try {
		const dump = await plainFile(settings, manifest, manifest.database, scratch);
		const connection = connectionOf(target.databaseUrl);
		const tool = toolFor(settings.env, 'pg_restore', 'PG_RESTORE');
		const result = await runTo(
			tool,
			[
				'--no-owner',
				'--no-privileges',
				'--single-transaction',
				'--exit-on-error',
				...connectionOptions(connection),
				dump
			],
			connectionEnvironment(connection, settings.env),
			'ignore'
		);
		if (result.spawnError !== undefined || result.code !== 0) {
			throw new Failure(`pg_restore failed, and nothing was loaded.\n  ${tail(result.stderr)}`);
		}
		const counts = await target.countsOf(target.databaseUrl);

		let files: Restored['files'];
		if (manifest.files !== null && target.storageRoot !== undefined) {
			const archive = await plainFile(settings, manifest, manifest.files, scratch);
			mkdirSync(target.storageRoot, { recursive: true });
			const failure = await unpackTree(archive, target.storageRoot);
			if (failure !== undefined) throw new Failure(`The files could not be unpacked: ${failure}`);
			const tree = measureTree(target.storageRoot);
			files = { count: tree.files, totalBytes: tree.bytes };
		}
		return { counts, files };
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}

export interface DrillReport {
	name: string;
	tables: number;
	rows: number;
	differences: CountDifference[];
	files:
		{ expected: number; actual: number; bytesExpected: number; bytesActual: number } | undefined;
	ok: boolean;
}

/**
 * The restore drill: loads a backup into a scratch database next to the live one, and a scratch
 * directory, compares the rows of every table and the files with what the manifest says, and removes
 * both. It touches nothing that is live.
 */
export async function drillBackup(
	settings: BackupSettings,
	name: string,
	countsOf: (url: string) => Promise<Counts>
): Promise<DrillReport> {
	const manifest = readManifest(settings.dir, name);
	const scratchName = `teach_drill_${randomBytes(5).toString('hex')}`;
	const scratchUrl = withDatabase(settings.databaseUrl, scratchName);
	const scratchFiles = mkdtempSync(join(settings.dir, '.drill-files-'));
	await settings.pool.query(`create database ${scratchName}`);
	try {
		const restored = await restoreBackup(settings, name, {
			databaseUrl: scratchUrl,
			storageRoot: manifest.files === null ? undefined : scratchFiles,
			countsOf
		});
		const differences = compareCounts(manifest.database.tables, restored.counts);
		const files =
			manifest.files !== null && restored.files !== undefined
				? {
						expected: manifest.files.count,
						actual: restored.files.count,
						bytesExpected: manifest.files.totalBytes,
						bytesActual: restored.files.totalBytes
					}
				: undefined;
		const filesOk =
			files === undefined ||
			(files.expected === files.actual && files.bytesExpected === files.bytesActual);
		return {
			name,
			tables: Object.keys(restored.counts).length,
			rows: Object.values(restored.counts).reduce((sum, n) => sum + n, 0),
			differences,
			files,
			ok: differences.length === 0 && filesOk
		};
	} finally {
		rmSync(scratchFiles, { recursive: true, force: true });
		await settings.pool.query(`drop database if exists ${scratchName} with (force)`);
	}
}

/** Records when a drill last passed, next to the backups, for the monitoring. */
export function recordDrill(dir: string, report: DrillReport, now: Date): void {
	writeFileSync(
		join(dir, '.last-drill.json'),
		JSON.stringify({ at: now.toISOString(), backup: report.name, ok: report.ok })
	);
}

export function lastDrill(dir: string): { at: string; backup: string; ok: boolean } | undefined {
	try {
		return JSON.parse(readFileSync(join(dir, '.last-drill.json'), 'utf8')) as {
			at: string;
			backup: string;
			ok: boolean;
		};
	} catch {
		return undefined;
	}
}
