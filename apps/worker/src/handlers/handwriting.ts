import { parseEnv } from '@teach/config';
import { toClientItem } from '@teach/core';
import {
	deleteOldLlmRequests,
	failTranscription,
	findServerItem,
	listCaptureAssets,
	recordTranscription,
	type Db
} from '@teach/db';
import {
	gatewayVision,
	handwritingKindOf,
	runRetention,
	transcribePhotos,
	type Vision
} from '@teach/handwriting';
import { handwritingRetention, handwritingTranscribe, type InputOf } from '@teach/jobs';
import { createFilesystemDriver, type StorageDriver } from '@teach/storage';
import type { JobHandler } from '../handler';
import { workerGateway } from './gateway';

/** A failure the admin reads in the job list: the reason word, never the model's text. */
class HandwritingError extends Error {
	constructor(reason: string) {
		super(reason);
		this.name = 'HandwritingError';
	}
}

export interface HandwritingDeps {
	/** The reader of the pages for a job: the vision slot, or a stand-in in tests. */
	vision: (db: Db, target: { userId: string; courseId: string; captureId: string }) => Vision;
	storage: () => StorageDriver;
}

/** The ids of the gaps of an item that are typed, in order. */
const gapIdsOf = (layout: ReturnType<typeof toClientItem>['layout']): string[] =>
	layout.kind === 'gaps' ? layout.gaps.map((gap) => gap.id) : [];

/**
 * Reads the pages of a capture with the vision slot and keeps the transcription on the first
 * page. Everything before the commit only reads and calls the model, so a second run after a
 * crash is safe; `recordTranscription` writes once. The last failed try marks the capture as
 * failed, so that the learner is told and may take the photo again, never left waiting.
 */
export function createTranscribeHandler(
	deps: HandwritingDeps
): JobHandler<InputOf<typeof handwritingTranscribe>> {
	return async (context) => {
		const { captureId } = context.input;
		const pages = await listCaptureAssets(context.db, captureId);
		const lead = pages[0];
		if (!lead) throw new HandwritingError('capture_not_found');
		if (lead.transcriptionStatus !== 'pending') {
			await context.commit();
			return;
		}
		const final = context.attempt >= handwritingTranscribe.retry.attempts;
		const fail = async (reason: string): Promise<void> => {
			if (!final) throw new HandwritingError(reason);
			await context.commit((tx) => failTranscription(tx, captureId));
		};

		const item = await findServerItem(context.db, lead.itemId);
		if (!item || item.courseId !== lead.courseId) return fail('item_not_found');
		const layout = toClientItem(item).layout;
		const kind = handwritingKindOf(layout);
		if (kind === null) return fail('item_not_photographable');

		const storage = deps.storage();
		const files = [];
		for (const page of pages) {
			if (page.storageKey === null) return fail('photo_removed');
			try {
				files.push({ mediaType: page.mediaType, bytes: await storage.read(page.storageKey) });
			} catch {
				return fail('photo_unreadable');
			}
		}

		const result = await transcribePhotos(
			deps.vision(context.db, {
				userId: lead.userId,
				courseId: lead.courseId,
				captureId
			}),
			{ kind, taskMd: item.promptMd, gapIds: gapIdsOf(layout), pages: files }
		);
		if (!result.ok) return fail(result.reason);
		const { transcription, md, model } = result;
		await context.commit(async (tx) => {
			await recordTranscription(tx, captureId, {
				transcription: { ...transcription },
				transcriptionMd: md,
				transcriptionModel: model
			});
		});
	};
}

let storage: StorageDriver | undefined;
/** The directory of the uploads, the same one the web app writes to. */
export function workerStorage(env: NodeJS.ProcessEnv = process.env): StorageDriver {
	storage ??= createFilesystemDriver(env.STORAGE_DIR || 'data/storage');
	return storage;
}

export const transcribeHandler = createTranscribeHandler({
	vision: (db, target) =>
		gatewayVision(workerGateway(db), {
			userId: target.userId,
			courseId: target.courseId,
			entityKind: 'attempt_asset',
			entityId: target.captureId
		}),
	storage: () => workerStorage()
});

export interface RetentionDeps {
	storage: () => StorageDriver;
	now: () => Date;
	retentionDays: () => number | undefined;
}

/** Stored answers of background model calls are kept this long for jobs that run again. */
export const STORED_REQUEST_DAYS = 14;
/** A request still waiting in a batch after this long belongs to a batch that is dead. */
export const STORED_PENDING_DAYS = 30;

const DAY_MS = 86_400_000;

/**
 * The daily removal of what is past its time: photos of handwriting, and the stored requests of
 * background model calls (`llm_request`), which only serve jobs that run again.
 */
export function createRetentionHandler(
	deps: RetentionDeps
): JobHandler<InputOf<typeof handwritingRetention>> {
	return async (context) => {
		const now = deps.now().getTime();
		await deleteOldLlmRequests(context.db, {
			before: new Date(now - STORED_REQUEST_DAYS * DAY_MS),
			pendingBefore: new Date(now - STORED_PENDING_DAYS * DAY_MS)
		});
		const days = deps.retentionDays();
		const result = await runRetention(
			{ db: context.db, storage: deps.storage(), now: deps.now },
			days === undefined ? undefined : { retentionDays: days, abandonedDays: 7 }
		);
		// A file that could not be deleted fails the run, and the queue tries it again.
		if (result.failed > 0) throw new HandwritingError(`photos_not_removed_${result.failed}`);
		await context.commit();
	};
}

export const retentionHandler = createRetentionHandler({
	storage: () => workerStorage(),
	now: () => new Date(),
	retentionDays: () =>
		parseEnv(process.env, ['HANDWRITING_RETENTION_DAYS']).HANDWRITING_RETENTION_DAYS
});
