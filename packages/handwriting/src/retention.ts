import {
	listExpiredAssets,
	listStoredAssetsOf,
	markPhotoRemoved,
	type AttemptAsset,
	type Db
} from '@teach/db';
import type { StorageDriver } from '@teach/storage';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface RetentionPolicy {
	/** Days after the confirmation of the transcription that the photo stays (docs/08: 90). */
	retentionDays: number;
	/** Days after the upload that a photo stays when it was never confirmed. */
	abandonedDays: number;
}

export const defaultRetention: RetentionPolicy = { retentionDays: 90, abandonedDays: 7 };

export interface RemovalResult {
	removed: number;
	failed: number;
}

/**
 * Deletes the files and then forgets their keys. The file goes first: a crash between the two
 * steps leaves a key whose file is gone, which the next run removes without an error, and never
 * a file that nothing points to. Only the transcription of the answer remains.
 */
export async function removePhotos(
	db: Db,
	storage: StorageDriver,
	assets: readonly AttemptAsset[],
	at: Date
): Promise<RemovalResult> {
	const done: string[] = [];
	let failed = 0;
	for (const asset of assets) {
		if (asset.storageKey === null) continue;
		try {
			await storage.delete(asset.storageKey);
			done.push(asset.id);
		} catch {
			failed += 1;
		}
	}
	await markPhotoRemoved(db, done, at);
	return { removed: done.length, failed };
}

const BATCH = 200;
const MAX_BATCHES = 50;

/** Removes every photo that is past its time as of `now`. Run daily by the worker. */
export async function runRetention(
	deps: { db: Db; storage: StorageDriver; now: () => Date },
	policy: RetentionPolicy = defaultRetention
): Promise<RemovalResult> {
	const now = deps.now();
	const cutoffs = {
		confirmedBefore: new Date(now.getTime() - policy.retentionDays * DAY_MS),
		abandonedBefore: new Date(now.getTime() - policy.abandonedDays * DAY_MS)
	};
	const total: RemovalResult = { removed: 0, failed: 0 };
	for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
		const expired = await listExpiredAssets(deps.db, cutoffs, BATCH);
		if (expired.length === 0) break;
		const result = await removePhotos(deps.db, deps.storage, expired, now);
		total.removed += result.removed;
		total.failed += result.failed;
		// Photos that could not be deleted come back in the next batch; do not spin on them.
		if (result.removed === 0) break;
	}
	return total;
}

/** Removes all photos of a person or a course, for the deletion of an account or a course. */
export async function removePhotosOf(
	deps: { db: Db; storage: StorageDriver; now: () => Date },
	scope: { userId: string } | { courseId: string }
): Promise<RemovalResult> {
	const total: RemovalResult = { removed: 0, failed: 0 };
	for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
		const stored = await listStoredAssetsOf(deps.db, scope, BATCH);
		if (stored.length === 0) break;
		const result = await removePhotos(deps.db, deps.storage, stored, deps.now());
		total.removed += result.removed;
		total.failed += result.failed;
		if (result.removed === 0) break;
	}
	return total;
}

/** The key of a photo: below the person, so that nothing about it says what it shows. */
export function photoKey(
	userId: string,
	captureId: string,
	page: number,
	extension: string
): string {
	return `handwriting/${userId}/${captureId}/${page}.${extension}`;
}
