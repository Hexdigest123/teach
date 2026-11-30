import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAttemptFixture } from '@teach/db/fixtures';
import {
	confirmCapture,
	findAttemptAsset,
	insertAttemptAsset,
	startStudySession,
	type AttemptAsset
} from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { createFilesystemDriver, StorageError, type StorageDriver } from '@teach/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { photoKey, removePhotosOf, runRetention } from './retention';

const day = 24 * 60 * 60 * 1000;
const start = new Date('2026-01-01T12:00:00Z');
const at = (days: number) => new Date(start.getTime() + days * day);

describe('the retention of photos', () => {
	let database: TestDatabase;
	let directory: string;
	let storage: StorageDriver;

	beforeAll(async () => {
		database = await createTestDatabase();
		directory = await mkdtemp(join(tmpdir(), 'teach-photos-'));
		storage = createFilesystemDriver(directory);
	});
	afterAll(async () => {
		await database.drop();
		await rm(directory, { recursive: true, force: true });
	});

	/** A stored photo of a learner, confirmed on day `confirmedDay` of the fake clock, or never. */
	async function photo(confirmedDay: number | null, uploadedDay = confirmedDay ?? 0) {
		const { learner, course, item, attempt } = await createAttemptFixture(database.db);
		const session = await startStudySession(database.db, {
			userId: learner.id,
			courseId: course.id,
			mode: 'check'
		});
		const captureId = crypto.randomUUID();
		const key = photoKey(learner.id, captureId, 0, 'png');
		await storage.put(key, Uint8Array.from([1, 2, 3]));
		const row = await insertAttemptAsset(database.db, {
			id: captureId,
			userId: learner.id,
			courseId: course.id,
			studySessionId: session.id,
			itemId: item.id,
			captureId,
			page: 0,
			storageKey: key,
			sha256: 'a'.repeat(64),
			mediaType: 'image/png',
			sizeBytes: 3
		});
		await database.pool.query('update attempt_asset set created_at = $2 where id = $1', [
			row.id,
			at(uploadedDay)
		]);
		if (confirmedDay !== null)
			await confirmCapture(database.db, captureId, attempt.id, at(confirmedDay));
		return { row, key, learner, course };
	}

	const stored = async (asset: AttemptAsset) => (await findAttemptAsset(database.db, asset.id))!;

	it('removes a photo 90 days after the confirmation and not a day before', async () => {
		const { row, key } = await photo(0);
		const deps = { db: database.db, storage };

		await runRetention({ ...deps, now: () => at(89.9) });
		expect((await stored(row)).storageKey).toBe(key);
		expect(await storage.size(key)).toBe(3);

		const result = await runRetention({ ...deps, now: () => at(90.1) });
		expect(result.removed).toBeGreaterThanOrEqual(1);
		const after = await stored(row);
		expect(after.storageKey).toBeNull();
		expect(after.photoRemovedAt).not.toBeNull();
		expect(await storage.size(key)).toBeNull();
	});

	it('removes a photo that was never confirmed after the shorter time', async () => {
		const abandoned = await photo(null, 0);
		const recent = await photo(null, 8);
		await runRetention({ db: database.db, storage, now: () => at(9) });
		expect((await stored(abandoned.row)).storageKey).toBeNull();
		expect((await stored(recent.row)).storageKey).not.toBeNull();
	});

	it('follows the configured time and keeps the transcription', async () => {
		const { row } = await photo(0);
		await database.pool.query(
			"update attempt_asset set transcription_md = '$x=1$', transcription_status = 'done' where id = $1",
			[row.id]
		);
		await runRetention(
			{ db: database.db, storage, now: () => at(31) },
			{ retentionDays: 30, abandonedDays: 7 }
		);
		const after = await stored(row);
		expect(after.storageKey).toBeNull();
		expect(after.transcriptionMd).toBe('$x=1$');
	});

	it('is safe to run twice and counts a file that was gone already as removed', async () => {
		const { row, key } = await photo(0);
		await storage.delete(key);
		const deps = { db: database.db, storage, now: () => at(100) };
		await runRetention(deps);
		expect((await stored(row)).storageKey).toBeNull();
		expect(await runRetention(deps)).toEqual({ removed: 0, failed: 0 });
	});

	it('keeps the key of a photo whose file could not be deleted, and tries again', async () => {
		const { row, key } = await photo(0);
		let broken = true;
		const flaky: StorageDriver = {
			...storage,
			delete(target) {
				if (broken && target === key) {
					return Promise.reject(new StorageError('failed', 'disk'));
				}
				return storage.delete(target);
			}
		};
		const deps = { db: database.db, storage: flaky, now: () => at(100) };
		const first = await runRetention(deps);
		expect(first.failed).toBeGreaterThanOrEqual(1);
		expect((await stored(row)).storageKey).toBe(key);
		broken = false;
		await runRetention(deps);
		expect((await stored(row)).storageKey).toBeNull();
	});

	it('removes all photos of a person when asked, for the deletion of an account', async () => {
		const { row, key, learner } = await photo(0);
		const result = await removePhotosOf(
			{ db: database.db, storage, now: () => at(1) },
			{ userId: learner.id }
		);
		expect(result.removed).toBe(1);
		expect(await storage.size(key)).toBeNull();
		expect((await stored(row)).photoRemovedAt).not.toBeNull();
	});
});
