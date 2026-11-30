import type { Db } from '@teach/db';
import type { Enqueue } from '@teach/ingest';
import type { StorageDriver } from '@teach/storage';
import { getDb } from '../connections.ts';
import { enqueueIngest } from '../courses/ingest-queue.ts';
import { getStorage } from '../courses/services.ts';

/** What the review and processing routes use, made on first use: the build has no database to open. */
export interface ReviewDeps {
	db: Db;
	storage: StorageDriver;
	enqueue: Enqueue;
}

export function reviewDeps(): ReviewDeps {
	return {
		db: getDb(),
		storage: getStorage(),
		enqueue: (kind, input, target) => enqueueIngest(kind, input, target)
	};
}
