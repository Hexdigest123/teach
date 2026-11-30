import { error } from '@sveltejs/kit';
import { toClientItem } from '@teach/core';
import {
	confirmCapture,
	countOpenCaptures,
	findLatestCapture,
	findServerItem,
	findSessionItemAttempt,
	findStudySession,
	insertAttemptAsset,
	listCaptureAssets,
	retryTranscription,
	type AttemptAsset,
	type Db
} from '@teach/db';
import {
	handwritingKindOf,
	photoKey,
	photoLimits,
	preparePhoto,
	type PhotoProblem,
	type Transcription
} from '@teach/handwriting';
import { noopScanner, type StorageDriver, type VirusScanner } from '@teach/storage';
import { z } from 'zod';
import type { CaptureView } from '#lib/handwriting/types.ts';
import type { AttemptState, SubmitResult } from '#lib/study/types.ts';
import { studiedCourse } from '../study/access.ts';
import {
	loadAttemptState,
	parseAnswerBody,
	planOf,
	submitAnswer,
	type StudyDeps
} from '../study/service.ts';

export interface HandwritingDeps {
	db: Db;
	storage: StorageDriver;
	study: StudyDeps;
	scanner?: VirusScanner;
	now?: () => Date;
	/** Queues the reading of a capture: the job `handwriting.transcribe` of the learner. */
	enqueueTranscribe(target: { captureId: string; userId: string; courseId: string }): Promise<void>;
}

type User = { id: string; locale?: string } | null;

/** How many photographed pages one learner may upload in an hour that they have not confirmed. */
export const uploadsPerHour = 40;

const uuid = z.uuid();
const isId = (value: string): boolean => uuid.safeParse(value).success;

/** The capture of the person in this course, or the same 404 for every other case. */
async function ownedCapture(
	deps: HandwritingDeps,
	user: User,
	courseId: string,
	captureId: string
): Promise<{ lead: AttemptAsset; pages: AttemptAsset[] }> {
	const course = await studiedCourse(deps.db, user, courseId);
	const pages = isId(captureId) ? await listCaptureAssets(deps.db, captureId) : [];
	const lead = pages[0];
	if (!lead || lead.userId !== user!.id || lead.courseId !== course.id) error(404, 'Not found');
	return { lead, pages };
}

export function viewOf(lead: AttemptAsset, pages: AttemptAsset[]): CaptureView {
	return {
		captureId: lead.captureId,
		sessionId: lead.studySessionId,
		itemId: lead.itemId,
		status: lead.transcriptionStatus,
		pages: pages.map((page) => ({ page: page.page, available: page.storageKey !== null })),
		transcription:
			lead.transcriptionStatus === 'done' ? (lead.transcription as unknown as Transcription) : null,
		attemptId: lead.attemptId
	};
}

const problemStatus: Record<PhotoProblem, number> = {
	empty: 400,
	not_an_image: 415,
	too_large: 413,
	too_many_pixels: 413,
	infected: 422,
	invalid_file: 422
};

const isFile = (value: FormDataEntryValue): value is File => typeof value !== 'string';

/**
 * Stores the pages of one photographed answer and queues their reading. The person must have a
 * check session of their own with this task still open, and the task must take an answer that
 * can be written by hand. Every page is checked by its bytes and loses its metadata before it
 * is stored.
 */
export async function uploadCapture(
	deps: HandwritingDeps,
	user: User,
	courseId: string,
	request: Request
): Promise<CaptureView> {
	const { db } = deps;
	const course = await studiedCourse(db, user, courseId);

	const declared = Number(request.headers.get('content-length') ?? 0);
	if (declared > photoLimits.maxBytes * photoLimits.maxPages + 1024 * 1024) {
		error(413, 'The photos are too large');
	}
	let data: FormData;
	try {
		data = await request.formData();
	} catch {
		error(400, 'The request could not be read');
	}
	const sessionId = data.get('sessionId');
	const itemId = data.get('itemId');
	const files = data.getAll('photo').filter(isFile);
	if (typeof sessionId !== 'string' || typeof itemId !== 'string') error(400, 'Missing task');
	if (!isId(sessionId) || !isId(itemId)) error(400, 'Missing task');
	if (files.length === 0) error(400, 'No photo');
	if (files.length > photoLimits.maxPages) error(400, 'Too many pages');

	const session = await findStudySession(db, sessionId);
	if (!session || session.userId !== user!.id || session.courseId !== course.id) {
		error(404, 'Not found');
	}
	if (session.mode !== 'check' || session.endedAt !== null) error(409, 'The session is over');
	if (!planOf(session).includes(itemId)) error(404, 'Not found');
	const item = await findServerItem(db, itemId);
	if (!item || item.courseId !== course.id) error(404, 'Not found');
	if (handwritingKindOf(toClientItem(item).layout) === null) {
		error(422, 'This task cannot be answered with a photo');
	}
	if (await findSessionItemAttempt(db, session.id, item.id)) error(409, 'Already answered');

	const now = (deps.now ?? (() => new Date()))();
	const open = await countOpenCaptures(db, user!.id, new Date(now.getTime() - 60 * 60 * 1000));
	if (open + files.length > uploadsPerHour) error(429, 'Too many photos');

	const prepared = [];
	for (const file of files) {
		if (file.size > photoLimits.maxBytes) error(413, 'The photo is too large');
		const result = await preparePhoto(new Uint8Array(await file.arrayBuffer()), {
			scanner: deps.scanner ?? noopScanner
		});
		if (!result.ok) error(problemStatus[result.problem], 'The photo cannot be used');
		prepared.push(result.photo);
	}

	const captureId = crypto.randomUUID();
	const rows: AttemptAsset[] = [];
	for (const [page, photo] of prepared.entries()) {
		const key = photoKey(user!.id, captureId, page, photo.extension);
		await deps.storage.put(key, photo.bytes);
		rows.push(
			await insertAttemptAsset(db, {
				id: page === 0 ? captureId : undefined,
				userId: user!.id,
				courseId: course.id,
				studySessionId: session.id,
				itemId: item.id,
				captureId,
				page,
				storageKey: key,
				sha256: photo.sha256,
				mediaType: photo.mediaType,
				sizeBytes: photo.bytes.length,
				width: photo.width,
				height: photo.height
			})
		);
	}
	try {
		await deps.enqueueTranscribe({ captureId, userId: user!.id, courseId: course.id });
	} catch {
		// The capture stays and the person can ask again; the page offers it.
	}
	return viewOf(rows[0], rows);
}

/** The capture of the person for the task in front of them, to resume it after a reload. */
export async function loadLatestCapture(
	deps: HandwritingDeps,
	user: { id: string },
	sessionId: string,
	itemId: string
): Promise<CaptureView | null> {
	const lead = await findLatestCapture(deps.db, {
		userId: user.id,
		studySessionId: sessionId,
		itemId
	});
	if (!lead) return null;
	return viewOf(lead, await listCaptureAssets(deps.db, lead.captureId));
}

export async function loadCapture(
	deps: HandwritingDeps,
	user: User,
	courseId: string,
	captureId: string
): Promise<CaptureView> {
	const { lead, pages } = await ownedCapture(deps, user, courseId, captureId);
	return viewOf(lead, pages);
}

/** The bytes of one page, for the person who took it. A photo that was removed is gone. */
export async function readCapturePage(
	deps: HandwritingDeps,
	user: User,
	courseId: string,
	captureId: string,
	page: string
): Promise<{ bytes: Uint8Array; mediaType: string }> {
	const { pages } = await ownedCapture(deps, user, courseId, captureId);
	const found = /^[0-7]$/.test(page)
		? pages.find((entry) => entry.page === Number(page))
		: undefined;
	if (!found || found.storageKey === null) error(404, 'Not found');
	try {
		return { bytes: await deps.storage.read(found.storageKey), mediaType: found.mediaType };
	} catch {
		error(404, 'Not found');
	}
}

/** Asks for the reading again after it failed. */
export async function retryCapture(
	deps: HandwritingDeps,
	user: User,
	courseId: string,
	captureId: string
): Promise<CaptureView> {
	const { lead } = await ownedCapture(deps, user, courseId, captureId);
	if (lead.transcriptionStatus === 'failed') await retryTranscription(deps.db, captureId);
	const again = await ownedCapture(deps, user, courseId, captureId);
	if (again.lead.transcriptionStatus === 'pending') {
		try {
			// The failed run of the same capture is put back into the queue by the enqueue.
			await deps.enqueueTranscribe({ captureId, userId: user!.id, courseId: lead.courseId });
		} catch {
			error(503, 'The reading could not be queued');
		}
	}
	return viewOf(again.lead, again.pages);
}

const confirmSchema = z.strictObject({
	confidence: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
	answer: z.unknown(),
	durationMs: z.number().int().min(0).max(86_400_000).optional()
});

/**
 * The learner has looked at the reading, corrected it and confirms: the text they confirm is
 * the answer of record. It takes the route of a typed answer, `submitAnswer`, with the session
 * and the task that the photo was taken for, so that everything that applies to a typed answer
 * applies to this one. Confirming twice is one attempt.
 */
export async function confirmAnswer(
	deps: HandwritingDeps,
	user: User,
	courseId: string,
	captureId: string,
	rawBody: unknown
): Promise<SubmitResult> {
	const { lead } = await ownedCapture(deps, user, courseId, captureId);
	if (lead.attemptId !== null) {
		return loadAttemptState(deps.study, user, courseId, lead.attemptId);
	}
	if (lead.transcriptionStatus !== 'done') error(409, 'The photo is not read yet');
	const parsed = confirmSchema.safeParse(rawBody);
	if (!parsed.success) error(400, 'The answer is not in the form the route reads');

	const result: AttemptState = await submitAnswer(
		deps.study,
		user,
		courseId,
		parseAnswerBody({
			sessionId: lead.studySessionId,
			itemId: lead.itemId,
			confidence: parsed.data.confidence,
			answer: parsed.data.answer,
			durationMs: parsed.data.durationMs
		})
	);
	const attemptId = result.status === 'pending' ? result.attemptId : result.verdict.attemptId;
	await confirmCapture(deps.db, captureId, attemptId, (deps.now ?? (() => new Date()))());
	return result;
}
