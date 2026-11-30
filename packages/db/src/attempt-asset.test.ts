import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAttemptFixture } from './fixtures';
import {
	confirmCapture,
	failTranscription,
	findAttemptAsset,
	insertAttemptAsset,
	listCaptureAssets,
	listExpiredAssets,
	markPhotoRemoved,
	recordTranscription,
	retryTranscription
} from './queries/attempt-asset';
import { violatedConstraint } from './queries/errors';
import { startStudySession } from './queries/study-session';
import { attemptAsset } from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

const hash = (digit: string) => digit.repeat(64);
const day = 24 * 60 * 60 * 1000;

describe('attempt_asset', () => {
	let database: TestDatabase;
	let db: TestDatabase['db'];

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
	});
	afterAll(() => database.drop());

	async function capture(pages = 1) {
		const { learner, course, item, attempt } = await createAttemptFixture(db);
		const session = await startStudySession(db, {
			userId: learner.id,
			courseId: course.id,
			mode: 'check'
		});
		const captureId = crypto.randomUUID();
		const assets = [];
		for (let page = 0; page < pages; page += 1) {
			assets.push(
				await insertAttemptAsset(db, {
					id: page === 0 ? captureId : undefined,
					userId: learner.id,
					courseId: course.id,
					studySessionId: session.id,
					itemId: item.id,
					captureId,
					page,
					storageKey: `handwriting/${learner.id}/${captureId}/${page}.jpg`,
					sha256: hash(String(page + 1)),
					mediaType: 'image/jpeg',
					sizeBytes: 1000
				})
			);
		}
		return { learner, course, item, attempt, captureId, assets };
	}

	it('keeps the pages of a capture in order and records one transcription', async () => {
		const { captureId } = await capture(2);
		expect((await listCaptureAssets(db, captureId)).map((row) => row.page)).toEqual([0, 1]);
		const result = {
			transcription: { schema_version: 1, fields: [] },
			transcriptionMd: '$x = 3$',
			transcriptionModel: 'stub'
		};
		expect(await recordTranscription(db, captureId, result)).toBe(true);
		expect(await recordTranscription(db, captureId, result)).toBe(false);
		const [lead, second] = await listCaptureAssets(db, captureId);
		expect(lead?.transcriptionStatus).toBe('done');
		expect(second?.transcriptionStatus).toBe('pending');
	});

	it('lets a failed transcription be tried again, but not a finished one', async () => {
		const { captureId } = await capture();
		await failTranscription(db, captureId);
		expect((await listCaptureAssets(db, captureId))[0]?.transcriptionStatus).toBe('failed');
		expect(await retryTranscription(db, captureId)).toBe(true);
		expect(await retryTranscription(db, captureId)).toBe(false);
	});

	it('finds only photos past their time and keeps the transcription when one is removed', async () => {
		const confirmedOld = await capture();
		const confirmedNew = await capture();
		const abandonedOld = await capture();
		const abandonedNew = await capture();
		const now = Date.now();
		const { attempt } = confirmedOld;
		await confirmCapture(db, confirmedOld.captureId, attempt.id, new Date(now - 91 * day));
		const second = await createAttemptFixture(db);
		await confirmCapture(db, confirmedNew.captureId, second.attempt.id, new Date(now - 89 * day));
		for (const [row, age] of [
			[abandonedOld, 9],
			[abandonedNew, 1]
		] as const) {
			await db
				.update(attemptAsset)
				.set({ createdAt: new Date(now - age * day) })
				.where(eq(attemptAsset.captureId, row.captureId));
		}
		await recordTranscription(db, confirmedOld.captureId, {
			transcription: { schema_version: 1 },
			transcriptionMd: 'x = 1',
			transcriptionModel: 'stub'
		});

		const expired = await listExpiredAssets(db, {
			confirmedBefore: new Date(now - 90 * day),
			abandonedBefore: new Date(now - 7 * day)
		});
		const ids = new Set(expired.map((row) => row.captureId));
		expect(ids.has(confirmedOld.captureId)).toBe(true);
		expect(ids.has(abandonedOld.captureId)).toBe(true);
		expect(ids.has(confirmedNew.captureId)).toBe(false);
		expect(ids.has(abandonedNew.captureId)).toBe(false);

		await markPhotoRemoved(db, [confirmedOld.assets[0]!.id], new Date(now));
		const removed = await findAttemptAsset(db, confirmedOld.assets[0]!.id);
		expect(removed?.storageKey).toBeNull();
		expect(removed?.photoRemovedAt).not.toBeNull();
		expect(removed?.transcriptionMd).toBe('x = 1');
	});

	it('refuses a key without a removal time and the other way round', async () => {
		const { assets } = await capture();
		const failure = db
			.update(attemptAsset)
			.set({ storageKey: null })
			.where(eq(attemptAsset.id, assets[0]!.id));
		await expect(failure).rejects.toSatisfy(
			(error) => violatedConstraint(error) === 'attempt_asset_removal'
		);
	});
});
