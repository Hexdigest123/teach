import {
	collectAccountData,
	deleteAccountExports,
	exportKey,
	findAccountExportById,
	listExpiredExports,
	markExportBuilding,
	markExportFailed,
	markExportReady,
	type Db
} from '@teach/db';
import type { InputOf, accountExportBuild, accountExportSweep } from '@teach/jobs';
import { StorageError, ZipBuilder, type StorageDriver } from '@teach/storage';
import type { JobHandler } from '../handler';
import { workerStorage } from './handwriting';

/** How long a finished archive can be downloaded. */
export const EXPORT_DAYS = 7;
/** The files of an archive together may not be larger than this; the rest is listed, not packed. */
export const EXPORT_FILE_BYTES = 512 * 1024 * 1024;

export interface BuiltArchive {
	archive: Uint8Array;
	files: number;
	omitted: number;
}

/**
 * The archive of a person's data: `manifest.json`, one JSON file per table under `data/`, and the
 * files under `files/`. A file that is gone from storage, or that would take the archive over
 * the size limit, is named in the manifest and left out.
 */
export async function buildAccountArchive(
	db: Db,
	storage: StorageDriver,
	userId: string,
	now: Date
): Promise<BuiltArchive> {
	const data = await collectAccountData(db, userId);
	const zip = new ZipBuilder(now);
	const text = (value: unknown) => new TextEncoder().encode(JSON.stringify(value, null, 2));
	for (const [table, rows] of Object.entries(data.tables))
		zip.add(`data/${table}.json`, text(rows));

	const packed: { path: string; bytes: number }[] = [];
	const left: { path: string; bytes: number; reason: 'missing' | 'too_large' }[] = [];
	let total = 0;
	for (const file of data.files) {
		if (total + file.bytes > EXPORT_FILE_BYTES) {
			left.push({ path: file.path, bytes: file.bytes, reason: 'too_large' });
			continue;
		}
		try {
			const bytes = await storage.read(file.key);
			zip.add(file.path, bytes);
			total += bytes.length;
			packed.push({ path: file.path, bytes: bytes.length });
		} catch (error) {
			if (!(error instanceof StorageError) || error.code !== 'not_found') throw error;
			left.push({ path: file.path, bytes: file.bytes, reason: 'missing' });
		}
	}
	zip.add(
		'manifest.json',
		text({
			schema_version: 1,
			generated_at: now.toISOString(),
			tables: Object.fromEntries(Object.entries(data.tables).map(([k, rows]) => [k, rows.length])),
			files: packed,
			not_included: left
		})
	);
	return { archive: zip.finish(), files: packed.length, omitted: left.length };
}

export interface ExportDeps {
	storage: () => StorageDriver;
	now: () => Date;
}

class ExportError extends Error {
	constructor(reason: string) {
		super(reason);
		this.name = 'ExportError';
	}
}

export function createExportHandler(
	deps: ExportDeps
): JobHandler<InputOf<typeof accountExportBuild>> {
	return async (context) => {
		const row = await findAccountExportById(context.db, context.input.exportId);
		if (!row || row.status === 'ready') {
			await context.commit();
			return;
		}
		await markExportBuilding(context.db, row.id);
		try {
			const now = deps.now();
			const built = await buildAccountArchive(context.db, deps.storage(), row.userId, now);
			const key = exportKey(row.userId, row.id);
			await deps.storage().put(key, built.archive);
			await markExportReady(context.db, row.id, {
				key,
				bytes: built.archive.length,
				readyAt: now,
				expiresAt: new Date(now.getTime() + EXPORT_DAYS * 86_400_000)
			});
		} catch (error) {
			// The reason word only: no message, no path.
			if (context.attempt >= 3) await markExportFailed(context.db, row.id, 'build_failed');
			throw error instanceof Error ? error : new ExportError('build_failed');
		}
		await context.commit();
	};
}

/** Removes archives past their time and the leftovers of requests that never finished. */
export function createExportSweepHandler(
	deps: ExportDeps
): JobHandler<InputOf<typeof accountExportSweep>> {
	return async (context) => {
		const expired = await listExpiredExports(context.db, deps.now());
		const gone: string[] = [];
		for (const row of expired) {
			if (row.storageKey !== null) await deps.storage().delete(row.storageKey);
			gone.push(row.id);
		}
		await deleteAccountExports(context.db, gone);
		await context.commit();
	};
}

export const exportHandler = createExportHandler({
	storage: () => workerStorage(),
	now: () => new Date()
});
export const exportSweepHandler = createExportSweepHandler({
	storage: () => workerStorage(),
	now: () => new Date()
});
