import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createDb, databaseContents, recordAudit } from '@teach/db';
import { flag, text, yesOption, type Command, type OptionValues } from '../command';
import type { Context } from '../context';
import { confirmChange } from '../confirm';
import { describeError, Failure, UsageError } from '../errors';
import { formatTime, parseCount, printable } from '../format';
import {
	backupsToRemove,
	createBackup,
	drillBackup,
	listBackups,
	passphraseFrom,
	readManifest,
	recordDrill,
	removeBackups,
	restoreBackup,
	tableCounts,
	type BackupSettings,
	type PoolLike
} from '../backup/core';
import { defaultRetention, type Retention } from '../backup/retention';
import { declared, via } from './shared';

const dirOption = {
	type: 'string',
	value: 'directory',
	description: 'The directory of the backups. Default: BACKUP_DIR.'
} as const;

function directory(ctx: Context, values: OptionValues): string {
	const given = text(values, 'dir') ?? ctx.processEnv.BACKUP_DIR;
	if (given === undefined || given === '') {
		throw new UsageError('Say where the backups are with --dir or BACKUP_DIR.');
	}
	return resolve(given);
}

function retentionOf(values: OptionValues): Retention {
	const daily = text(values, 'keep-daily');
	const weekly = text(values, 'keep-weekly');
	const count = (value: string | undefined, fallback: number, name: string): number => {
		if (value === undefined) return fallback;
		const parsed = parseCount(value, 1_000);
		if (parsed === undefined || parsed < 1) {
			throw new UsageError(`${name} is a number from 1 to 1000, not "${printable(value)}".`);
		}
		return parsed;
	};
	return {
		daily: count(daily, defaultRetention.daily, '--keep-daily'),
		weekly: count(weekly, defaultRetention.weekly, '--keep-weekly')
	};
}

/** The connection pool that the database object of the context sits on. */
function poolOf(ctx: Context): PoolLike {
	const pool = (ctx.db() as unknown as { $client?: PoolLike }).$client;
	if (pool === undefined) throw new Error('the database object has no connection pool');
	return pool;
}

function settingsOf(ctx: Context, values: OptionValues): BackupSettings {
	const storage = text(values, 'files') ?? ctx.processEnv.STORAGE_ROOT;
	return {
		databaseUrl: declared(ctx.env.DATABASE_URL, 'DATABASE_URL'),
		pool: poolOf(ctx),
		dir: directory(ctx, values),
		passphrase: flag(values, 'plain') ? undefined : passphraseFrom(ctx.processEnv),
		storageRoot: storage === undefined || storage === '' ? undefined : resolve(storage),
		env: ctx.processEnv,
		log: (line) => ctx.err(line)
	};
}

/** The rows of every table of another database on the same server, which is opened for this and closed. */
async function countsOf(url: string) {
	const handle = createDb(url);
	try {
		return await tableCounts(handle.pool);
	} finally {
		await handle.close();
	}
}

const needPassphrase = (settings: BackupSettings, values: OptionValues): void => {
	if (settings.passphrase === undefined && !flag(values, 'plain')) {
		throw new Failure(
			'There is no backup passphrase. Set BACKUP_PASSPHRASE_FILE to a file that holds one, or give --plain to store the backup unencrypted.'
		);
	}
};

async function audit(
	ctx: Context,
	action: string,
	detail: Record<string, string | number | boolean>
) {
	try {
		await recordAudit(ctx.db(), { actorId: null, action, detail: { ...via(ctx), ...detail } });
	} catch (error) {
		ctx.err(
			`The audit entry ${action} could not be written (${printable(describeError(error))}); note it down yourself.`
		);
	}
}

const sharedOptions = {
	dir: dirOption,
	files: {
		type: 'string',
		value: 'directory',
		description: 'The uploaded files to save or restore. Default: STORAGE_ROOT.'
	},
	plain: {
		type: 'boolean',
		description:
			'Without encryption. Otherwise BACKUP_PASSPHRASE_FILE or BACKUP_PASSPHRASE is needed.'
	}
} as const;

const retentionOptions = {
	'keep-daily': {
		type: 'string',
		value: 'n',
		description: `Days to keep one backup of (default ${defaultRetention.daily}).`
	},
	'keep-weekly': {
		type: 'string',
		value: 'n',
		description: `Weeks to keep one backup of (default ${defaultRetention.weekly}).`
	}
} as const;

export const backupCreate: Command = {
	path: ['backup', 'create'],
	summary:
		'Back up the database and the uploaded files, and remove the backups past their retention.',
	usage: '[--dir <directory>] [--files <directory>] [--plain] [--no-prune]',
	description: [
		'Writes a directory teach-<UTC time> in the backup directory: a pg_dump in custom format, an',
		'archive of STORAGE_ROOT, and a manifest with the rows of every table. The counts and the dump',
		'come from one database snapshot, so they agree while people work. Both are encrypted with the',
		'passphrase from BACKUP_PASSPHRASE_FILE (or BACKUP_PASSPHRASE) unless --plain is given. The',
		'backup appears under its name only when it is whole.',
		'',
		'Afterwards the backups outside the retention are removed: the newest of each of the last 14',
		'days and of the last 8 weeks stay. --no-prune leaves them. Run it nightly (docs/13).',
		'',
		'A backup is on the server. Copy the directory off it as well; see docs/13.'
	].join('\n'),
	options: {
		...sharedOptions,
		...retentionOptions,
		'no-prune': { type: 'boolean', description: 'Do not remove old backups.' }
	},
	positionals: [],
	env: ['DATABASE_URL'],
	async run(ctx, { values }) {
		const settings = settingsOf(ctx, values);
		needPassphrase(settings, values);
		const retention = retentionOf(values);
		const manifest = await createBackup(settings, ctx.now());
		const tables = Object.keys(manifest.database.tables).length;
		const rows = Object.values(manifest.database.tables).reduce((sum, n) => sum + n, 0);
		ctx.out(
			`Backup ${manifest.name}: ${tables} tables, ${rows} rows${manifest.files === null ? ', no files' : `, ${manifest.files.count} files`}${manifest.encrypted ? ', encrypted' : ', NOT encrypted'}.`
		);
		let removed: string[] = [];
		if (!flag(values, 'no-prune')) {
			removed = backupsToRemove(settings.dir, retention);
			removeBackups(settings.dir, removed);
			if (removed.length > 0) ctx.out(`Removed ${removed.length} old backups.`);
		}
		await audit(ctx, 'cli.backup.create', { tables, rows, removed: removed.length });
		return 0;
	}
};

export const backupList: Command = {
	path: ['backup', 'list'],
	summary: 'List the backups.',
	usage: '[--dir <directory>]',
	description:
		'Lists the complete backups, newest last: name, size, rows, files and whether they are encrypted.',
	options: { dir: dirOption },
	positionals: [],
	env: [],
	// eslint-disable-next-line @typescript-eslint/require-await -- nothing here waits; a command is async
	async run(ctx, { values }) {
		const dir = directory(ctx, values);
		const names = listBackups(dir);
		if (names.length === 0) {
			ctx.out('There are no backups.');
			return 0;
		}
		for (const name of names) {
			const manifest = readManifest(dir, name);
			const rows = Object.values(manifest.database.tables).reduce((sum, n) => sum + n, 0);
			const megabytes = (manifest.database.bytes + (manifest.files?.bytes ?? 0)) / 1_048_576;
			ctx.out(
				`${name}  ${formatTime(new Date(manifest.createdAt))}  ${megabytes.toFixed(1)} MB  ${rows} rows  ${manifest.files?.count ?? 0} files  ${manifest.encrypted ? 'encrypted' : 'plain'}`
			);
		}
		return 0;
	}
};

export const backupPrune: Command = {
	path: ['backup', 'prune'],
	summary: 'Remove the backups past their retention.',
	usage: '[--dir <directory>] [--keep-daily <n>] [--keep-weekly <n>] [--yes]',
	description:
		'Removes the backups that are neither the newest of one of the last days nor of one of the last weeks. Nothing else in the directory is touched.',
	options: { dir: dirOption, ...retentionOptions, yes: yesOption },
	positionals: [],
	env: [],
	async run(ctx, { values }) {
		const dir = directory(ctx, values);
		const names = backupsToRemove(dir, retentionOf(values));
		if (names.length === 0) {
			ctx.out('Nothing to remove.');
			return 0;
		}
		await confirmChange(ctx, [`remove ${names.length} backups: ${names.join(', ')}`], {
			yes: flag(values, 'yes')
		});
		removeBackups(dir, names);
		ctx.out(`Removed ${names.length} backups.`);
		return 0;
	}
};

export const backupDrill: Command = {
	path: ['backup', 'drill'],
	summary: 'Prove that a backup restores: load it into a scratch database and compare every table.',
	usage: '[<backup>] [--dir <directory>] [--files <directory>]',
	description: [
		'The restore drill. Loads the backup (the newest without a name) into a new database next to',
		'the live one and an empty scratch directory, counts the rows of every table and the files,',
		'compares them with the manifest, and removes both. Nothing live is touched. The checksums of',
		'the stored files are checked first. Exits 1 when anything differs.',
		'',
		'The database user needs the right to create databases, and the extensions of the dump (vector)',
		'must be installed on the server, as they are on the production image.'
	].join('\n'),
	options: { ...sharedOptions },
	positionals: ['backup'],
	requiredPositionals: 0,
	env: ['DATABASE_URL'],
	async run(ctx, { values, positionals }) {
		const settings = settingsOf(ctx, values);
		const name = positionals[0] ?? listBackups(settings.dir).at(-1);
		if (name === undefined) throw new Failure('There is no backup to drill.');
		const report = await drillBackup(settings, name, countsOf);
		recordDrill(settings.dir, report, ctx.now());
		ctx.out(
			`Drill of ${report.name}: ${report.tables} tables and ${report.rows} rows restored${report.files === undefined ? '' : `, ${report.files.actual} files`}.`
		);
		for (const difference of report.differences) {
			ctx.out(
				`  DIFFERENT ${printable(difference.table)}: backup ${difference.expected ?? 'none'}, restored ${difference.actual ?? 'none'}`
			);
		}
		if (report.files !== undefined && !report.ok && report.differences.length === 0) {
			ctx.out(
				`  DIFFERENT files: backup ${report.files.expected} files and ${report.files.bytesExpected} bytes, restored ${report.files.actual} files and ${report.files.bytesActual} bytes`
			);
		}
		await audit(ctx, 'cli.backup.drill', {
			backup: report.name,
			rows: report.rows,
			ok: report.ok
		});
		if (!report.ok) throw new Failure('The restored database does not match the backup.');
		ctx.out('The restore matches the backup.');
		return 0;
	}
};

export const backupRestore: Command = {
	path: ['backup', 'restore'],
	summary: 'Load a backup into an empty database and an empty directory.',
	usage: '<backup> [--dir <directory>] [--files <directory>] [--yes]',
	description: [
		'The recovery. Loads the database of the backup into the empty database that DATABASE_URL',
		'names and unpacks the files into STORAGE_ROOT (or --files), which must be empty or not exist.',
		'There is no way to restore over data. The rows of every table are compared with the manifest',
		'afterwards. Redis is not restored: it rebuilds itself, and everyone signs in again.',
		'Then run `teach db migrate`.'
	].join('\n'),
	options: { ...sharedOptions, yes: yesOption },
	positionals: ['backup'],
	env: ['DATABASE_URL'],
	async run(ctx, { values, positionals }) {
		const settings = settingsOf(ctx, values);
		const name = declared(positionals[0], 'backup');
		const manifest = readManifest(settings.dir, name);
		const contents = await databaseContents(ctx.db());
		if (contents.relations.length > 0 || contents.schemas.length > 0) {
			throw new Failure(
				'The database is not empty. A restore goes only into an empty database; there is no way to override this.'
			);
		}
		if (
			settings.storageRoot !== undefined &&
			existsSync(settings.storageRoot) &&
			readdirSync(settings.storageRoot).length > 0
		) {
			throw new Failure('The directory for the files is not empty.');
		}
		await confirmChange(
			ctx,
			[
				`load ${name} (${formatTime(new Date(manifest.createdAt))}) into the empty database of DATABASE_URL`,
				settings.storageRoot !== undefined && manifest.files !== null
					? `unpack ${manifest.files.count} files into ${printable(settings.storageRoot)}`
					: 'restore no files'
			],
			{ yes: flag(values, 'yes') }
		);
		const restored = await restoreBackup(settings, name, {
			databaseUrl: settings.databaseUrl,
			storageRoot: manifest.files === null ? undefined : settings.storageRoot,
			countsOf
		});
		const differences = Object.entries(manifest.database.tables).filter(
			([table, count]) => restored.counts[table] !== count
		);
		ctx.out(
			`Restored ${name}: ${Object.keys(restored.counts).length} tables${restored.files === undefined ? '' : `, ${restored.files.count} files`}.`
		);
		await audit(ctx, 'cli.backup.restore', { backup: name, differences: differences.length });
		if (differences.length > 0) {
			throw new Failure(
				`${differences.length} tables have other row counts than the backup: ${differences.map(([table]) => printable(table)).join(', ')}.`
			);
		}
		ctx.out('Every table has the rows of the backup. Run `teach db migrate` next.');
		return 0;
	}
};
