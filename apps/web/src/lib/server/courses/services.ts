import { STORAGE_DIR } from '$app/env/private';
import { createFilesystemDriver, type StorageDriver } from '@teach/storage';
import { getAuthServices } from '../auth/index.ts';
import { getDb } from '../connections.ts';
import type { CourseDeps } from './courses.ts';
import type { FileDeps } from './files.ts';
import { enqueueIngest } from './ingest-queue.ts';
import type { ReingestDeps } from './reingest.ts';
import type { SourceDeps } from './sources.ts';

let storage: StorageDriver | undefined;

/** The place for uploaded files: STORAGE_DIR, or data/storage under the working directory. */
export function getStorage(): StorageDriver {
	storage ??= createFilesystemDriver(STORAGE_DIR ?? 'data/storage');
	return storage;
}

/** What the course routes use, made on first use: the build has no database to open. */
export function courseDeps(): CourseDeps {
	return { db: getDb() };
}

export function sourceDeps(): SourceDeps {
	return { db: getDb(), storage: getStorage() };
}

export function fileDeps(): FileDeps {
	return { db: getDb(), storage: getStorage() };
}

export function reingestDeps(): ReingestDeps {
	return {
		db: getDb(),
		storage: getStorage(),
		enqueue: enqueueIngest,
		audit: (event, entry) => getAuthServices().auditor.fromEvent(event, entry)
	};
}
