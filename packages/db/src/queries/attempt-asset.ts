import { and, asc, desc, eq, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { attemptAsset } from '../schema';
import type { TranscriptionStatus, Versioned } from '../schema';

export type AttemptAsset = typeof attemptAsset.$inferSelect;

export interface NewAttemptAsset {
	id?: string;
	userId: string;
	courseId: string;
	studySessionId: string;
	itemId: string;
	captureId: string;
	page: number;
	storageKey: string;
	sha256: string;
	mediaType: string;
	sizeBytes: number;
	width?: number | null;
	height?: number | null;
}

export async function insertAttemptAsset(
	db: Executor,
	input: NewAttemptAsset
): Promise<AttemptAsset> {
	const [row] = await db.insert(attemptAsset).values(input).returning();
	return row!;
}

export async function findAttemptAsset(
	db: Executor,
	assetId: string
): Promise<AttemptAsset | undefined> {
	const [row] = await db.select().from(attemptAsset).where(eq(attemptAsset.id, assetId)).limit(1);
	return row;
}

/** The pages of a capture, first to last. */
export async function listCaptureAssets(db: Executor, captureId: string): Promise<AttemptAsset[]> {
	return db
		.select()
		.from(attemptAsset)
		.where(eq(attemptAsset.captureId, captureId))
		.orderBy(asc(attemptAsset.page));
}

/** The pages that belong to one attempt, first to last. */
export async function listAttemptAssets(db: Executor, attemptId: string): Promise<AttemptAsset[]> {
	return db
		.select()
		.from(attemptAsset)
		.where(eq(attemptAsset.attemptId, attemptId))
		.orderBy(asc(attemptAsset.captureId), asc(attemptAsset.page));
}

export interface TranscriptionResult {
	transcription: Versioned;
	transcriptionMd: string;
	transcriptionModel: string;
}

/** Writes what the model read onto the first page of the capture. Returns false when it has a result already. */
export async function recordTranscription(
	db: Executor,
	captureId: string,
	result: TranscriptionResult
): Promise<boolean> {
	const rows = await db
		.update(attemptAsset)
		.set({ ...result, transcriptionStatus: 'done' satisfies TranscriptionStatus })
		.where(
			and(
				eq(attemptAsset.captureId, captureId),
				eq(attemptAsset.page, 0),
				eq(attemptAsset.transcriptionStatus, 'pending')
			)
		)
		.returning({ id: attemptAsset.id });
	return rows.length > 0;
}

/** The transcription did not succeed; the learner is told and may take another photo. */
export async function failTranscription(db: Executor, captureId: string): Promise<void> {
	await db
		.update(attemptAsset)
		.set({ transcriptionStatus: 'failed' satisfies TranscriptionStatus })
		.where(
			and(
				eq(attemptAsset.captureId, captureId),
				eq(attemptAsset.page, 0),
				eq(attemptAsset.transcriptionStatus, 'pending')
			)
		);
}

/** Lets the capture be transcribed again after a failure. */
export async function retryTranscription(db: Executor, captureId: string): Promise<boolean> {
	const rows = await db
		.update(attemptAsset)
		.set({ transcriptionStatus: 'pending' satisfies TranscriptionStatus })
		.where(
			and(
				eq(attemptAsset.captureId, captureId),
				eq(attemptAsset.page, 0),
				eq(attemptAsset.transcriptionStatus, 'failed'),
				isNull(attemptAsset.confirmedAt)
			)
		)
		.returning({ id: attemptAsset.id });
	return rows.length > 0;
}

/**
 * Ties the pages of a capture to the attempt the confirmed transcription made, and starts the
 * retention clock. A capture that has an attempt already keeps it.
 */
export async function confirmCapture(
	db: Executor,
	captureId: string,
	attemptId: string,
	at: Date
): Promise<void> {
	await db
		.update(attemptAsset)
		.set({ attemptId, confirmedAt: at })
		.where(and(eq(attemptAsset.captureId, captureId), isNull(attemptAsset.attemptId)));
}

export interface ExpiryCutoffs {
	/** Photos of confirmed answers older than this since confirmation are removed. */
	confirmedBefore: Date;
	/** Photos that were never confirmed, older than this since upload. */
	abandonedBefore: Date;
}

/** Photos that are still stored and past their time. */
export async function listExpiredAssets(
	db: Executor,
	cutoffs: ExpiryCutoffs,
	limit = 200
): Promise<AttemptAsset[]> {
	return db
		.select()
		.from(attemptAsset)
		.where(
			and(
				isNotNull(attemptAsset.storageKey),
				or(
					and(
						isNotNull(attemptAsset.confirmedAt),
						lt(attemptAsset.confirmedAt, cutoffs.confirmedBefore)
					),
					and(isNull(attemptAsset.confirmedAt), lt(attemptAsset.createdAt, cutoffs.abandonedBefore))
				)
			)
		)
		.orderBy(asc(attemptAsset.createdAt))
		.limit(limit);
}

/** After the file is gone: forgets its key and notes when. Only the transcription remains. */
export async function markPhotoRemoved(db: Executor, assetIds: string[], at: Date): Promise<void> {
	if (assetIds.length === 0) return;
	await db
		.update(attemptAsset)
		.set({ storageKey: null, photoRemovedAt: at })
		.where(and(inArray(attemptAsset.id, assetIds), isNotNull(attemptAsset.storageKey)));
}

/** How many photos of a person's current capture of an item are stored, to bound what one learner uploads. */
export async function countOpenCaptures(
	db: Executor,
	userId: string,
	since: Date
): Promise<number> {
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(attemptAsset)
		.where(
			and(
				eq(attemptAsset.userId, userId),
				isNull(attemptAsset.confirmedAt),
				sql`${attemptAsset.createdAt} > ${since}`
			)
		);
	return row?.count ?? 0;
}

/** Photos of a person or a course that are still stored, for removing them when the person or the course goes. */
export async function listStoredAssetsOf(
	db: Executor,
	scope: { userId: string } | { courseId: string },
	limit = 500
): Promise<AttemptAsset[]> {
	const owner =
		'userId' in scope
			? eq(attemptAsset.userId, scope.userId)
			: eq(attemptAsset.courseId, scope.courseId);
	return db
		.select()
		.from(attemptAsset)
		.where(and(owner, isNotNull(attemptAsset.storageKey)))
		.orderBy(asc(attemptAsset.createdAt))
		.limit(limit);
}

/** The newest capture of a learner for one task of a session: its first page. */
export async function findLatestCapture(
	db: Executor,
	target: { userId: string; studySessionId: string; itemId: string }
): Promise<AttemptAsset | undefined> {
	const [row] = await db
		.select()
		.from(attemptAsset)
		.where(
			and(
				eq(attemptAsset.userId, target.userId),
				eq(attemptAsset.studySessionId, target.studySessionId),
				eq(attemptAsset.itemId, target.itemId),
				eq(attemptAsset.page, 0)
			)
		)
		.orderBy(desc(attemptAsset.createdAt), desc(attemptAsset.id))
		.limit(1);
	return row;
}
