import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isHttpError } from '@sveltejs/kit';
import {
	addCourseMember,
	listAttemptAssets,
	recordTranscription,
	schema,
	type Db
} from '@teach/db';
import { m2Items, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { outputFromDraft, normaliseTranscription, transcriptionMd } from '@teach/handwriting';
import { createFilesystemDriver } from '@teach/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CaptureView } from '#lib/handwriting/types.ts';
import { rawAnswer } from '../study/raw-answers.ts';
import { startCheckSession, submitAnswer } from '../study/service.ts';
import {
	confirmAnswer,
	loadCapture,
	loadLatestCapture,
	readCapturePage,
	retryCapture,
	uploadCapture,
	type HandwritingDeps
} from './service.ts';
import { fixturePhoto, studyDeps, uploadRequest } from './testing.ts';

async function status(call: Promise<unknown>): Promise<number> {
	try {
		await call;
	} catch (error) {
		if (isHttpError(error)) return error.status;
		throw error;
	}
	return 0;
}

describe('the photographed answer', () => {
	let database: TestDatabase;
	let db: Db;
	let directory: string;
	let deps: HandwritingDeps;
	const queued: { captureId: string; userId: string; courseId: string }[] = [];
	let owner: { id: string };
	let member: { id: string };
	let stranger: { id: string };
	let courseId: string;
	let itemIds: string[];
	const itemOf = (key: string) => itemIds[m2Items.findIndex((item) => item.key === key)];

	const newUser = async (name: string) => {
		const [row] = await db
			.insert(schema.user)
			.values({ name, email: `${name.toLowerCase()}@example.org` })
			.returning();
		return row;
	};

	beforeAll(async () => {
		database = await createTestDatabase();
		db = database.db;
		directory = await mkdtemp(join(tmpdir(), 'teach-photo-spec-'));
		owner = await newUser('Owner');
		member = await newUser('Member');
		stranger = await newUser('Stranger');
		const seeded = await seedM2Course(db, owner.id);
		courseId = seeded.course.id;
		itemIds = seeded.itemIds;
		await addCourseMember(db, courseId, member.id, 'learner');
		deps = {
			db,
			storage: createFilesystemDriver(directory),
			study: studyDeps(db),
			enqueueTranscribe: (target) => {
				queued.push(target);
				return Promise.resolve();
			}
		};
	});
	afterAll(async () => {
		await database.drop();
		await rm(directory, { recursive: true, force: true });
	});

	/** The learner's session, the photo uploaded for one task, and the reading written as the worker would. */
	async function photographed(
		user: { id: string },
		key: string,
		reading: Parameters<typeof outputFromDraft>[0],
		uncertain: string[] = []
	) {
		const session = await startCheckSession(deps.study, user, courseId);
		const itemId = itemOf(key);
		const view = await uploadCapture(
			deps,
			user,
			courseId,
			uploadRequest(session.id, itemId, [{ bytes: fixturePhoto() }])
		);
		const transcription = normaliseTranscription('formula', outputFromDraft(reading, uncertain), {
			pageCount: 1
		});
		await recordTranscription(db, view.captureId, {
			transcription: { ...transcription },
			transcriptionMd: transcriptionMd(transcription),
			transcriptionModel: 'stub'
		});
		return { session, itemId, view };
	}

	it('refuses a visitor who is not signed in, on every function', async () => {
		const id = crypto.randomUUID();
		expect(await status(uploadCapture(deps, null, courseId, uploadRequest(id, id, [])))).toBe(401);
		expect(await status(loadCapture(deps, null, courseId, id))).toBe(401);
		expect(await status(readCapturePage(deps, null, courseId, id, '0'))).toBe(401);
		expect(await status(retryCapture(deps, null, courseId, id))).toBe(401);
		expect(await status(confirmAnswer(deps, null, courseId, id, {}))).toBe(401);
	});

	it('queues the reading of an upload and tells the browser nothing of where the pages are kept', async () => {
		const session = await startCheckSession(deps.study, owner, courseId);
		const view = await uploadCapture(
			deps,
			owner,
			courseId,
			uploadRequest(session.id, itemOf('number-integer'), [
				{ bytes: fixturePhoto() },
				{ bytes: fixturePhoto('page-2.png'), name: 'second.png' }
			])
		);
		expect(view).toMatchObject({ status: 'pending', transcription: null, attemptId: null });
		expect(view.pages).toEqual([
			{ page: 0, available: true },
			{ page: 1, available: true }
		]);
		expect(queued.at(-1)).toEqual({ captureId: view.captureId, userId: owner.id, courseId });
		// What the browser is told names no file and no key.
		expect(JSON.stringify(view)).not.toMatch(/handwriting\/|storage|\.jpg|\.png/);
		// Not tied to an attempt before the confirmation.
		expect(view.attemptId).toBeNull();
	});

	it('shows a photo, its reading and its confirmation to the person who took it and to nobody else', async () => {
		const { view } = await photographed(owner, 'number-integer', { kind: 'math', latex: '7' });
		const mine = await readCapturePage(deps, owner, courseId, view.captureId, '0');
		expect(mine.mediaType).toBe('image/jpeg');
		expect(Array.from(mine.bytes.subarray(0, 3))).toEqual([0xff, 0xd8, 0xff]);
		expect((await loadCapture(deps, owner, courseId, view.captureId)).status).toBe('done');

		// A second member of the same course, and a person who is not in the course at all.
		for (const other of [member, stranger]) {
			expect(await status(loadCapture(deps, other, courseId, view.captureId))).toBe(404);
			expect(await status(readCapturePage(deps, other, courseId, view.captureId, '0'))).toBe(404);
			expect(await status(retryCapture(deps, other, courseId, view.captureId))).toBe(404);
			expect(
				await status(
					confirmAnswer(deps, other, courseId, view.captureId, {
						confidence: 3,
						answer: rawAnswer('number-integer')
					})
				)
			).toBe(404);
		}
		// The ids that nobody has give the same answer.
		expect(await status(loadCapture(deps, owner, courseId, crypto.randomUUID()))).toBe(404);
		expect(await status(loadCapture(deps, owner, courseId, 'not-an-id'))).toBe(404);
		expect(await status(readCapturePage(deps, owner, courseId, view.captureId, '5'))).toBe(404);
		expect(await status(readCapturePage(deps, owner, courseId, view.captureId, '../0'))).toBe(404);
		// Another course's id gives nothing either.
		expect(await status(loadCapture(deps, owner, crypto.randomUUID(), view.captureId))).toBe(404);
		// Nothing of the first person's was confirmed by the attempts to confirm it.
		expect((await loadCapture(deps, owner, courseId, view.captureId)).attemptId).toBeNull();
	});

	it('refuses an upload for a session, a task or a course of another person', async () => {
		const session = await startCheckSession(deps.study, owner, courseId);
		const photo = [{ bytes: fixturePhoto() }];
		// Another member's own session is not theirs to use, and a stranger has no course.
		expect(
			await status(
				uploadCapture(
					deps,
					member,
					courseId,
					uploadRequest(session.id, itemOf('number-integer'), photo)
				)
			)
		).toBe(404);
		expect(
			await status(
				uploadCapture(
					deps,
					stranger,
					courseId,
					uploadRequest(session.id, itemOf('number-integer'), photo)
				)
			)
		).toBe(404);
		// A task that is not in the plan of the session.
		expect(
			await status(
				uploadCapture(deps, owner, courseId, uploadRequest(session.id, crypto.randomUUID(), photo))
			)
		).toBe(404);
		// A task that cannot be answered by hand.
		expect(
			await status(
				uploadCapture(
					deps,
					owner,
					courseId,
					uploadRequest(session.id, itemOf('choice-primes'), photo)
				)
			)
		).toBe(422);
		// Not a picture, and nothing at all.
		expect(
			await status(
				uploadCapture(
					deps,
					owner,
					courseId,
					uploadRequest(session.id, itemOf('number-integer'), [
						{ bytes: new TextEncoder().encode('%PDF-1.7') }
					])
				)
			)
		).toBe(415);
		expect(
			await status(
				uploadCapture(
					deps,
					owner,
					courseId,
					uploadRequest(session.id, itemOf('number-integer'), [])
				)
			)
		).toBe(400);
	});

	it('takes the same path as a typed answer once the person confirms', async () => {
		// The answer of the typed route, in a session of its own.
		const typedSession = await startCheckSession(deps.study, member, courseId);
		const typed = await submitAnswer(deps.study, member, courseId, {
			sessionId: typedSession.id,
			itemId: itemOf('number-integer'),
			confidence: 3,
			answer: rawAnswer('number-integer')
		});

		const { view, session } = await photographed(owner, 'number-integer', {
			kind: 'math',
			latex: '7'
		});
		const body = { confidence: 3, answer: rawAnswer('number-integer') };
		const confirmed = await confirmAnswer(deps, owner, courseId, view.captureId, body);
		expect(confirmed.status).toBe('resolved');
		if (confirmed.status !== 'resolved' || typed.status !== 'resolved') throw new Error('verdict');
		expect(confirmed.verdict.outcome).toBe(typed.verdict.outcome);
		expect(confirmed.verdict.source).toBe(typed.verdict.source);
		expect(confirmed.verdict.display).toEqual(typed.verdict.display);

		// The attempt is the one of a typed answer: same session, same task, one per task.
		const after = await loadCapture(deps, owner, courseId, view.captureId);
		expect(after.attemptId).toBe(confirmed.verdict.attemptId);
		const rows = await listAttemptAssets(db, confirmed.verdict.attemptId);
		expect(rows.map((row) => row.confirmedAt !== null)).toEqual([true]);

		// Confirming again is the same attempt, and the person cannot photograph the task again.
		const again = await confirmAnswer(deps, owner, courseId, view.captureId, body);
		expect(again.status === 'resolved' && again.verdict.attemptId).toBe(
			confirmed.verdict.attemptId
		);
		expect(
			await status(
				uploadCapture(
					deps,
					owner,
					courseId,
					uploadRequest(session.id, itemOf('number-integer'), [{ bytes: fixturePhoto() }])
				)
			)
		).toBe(409);
		expect(
			await status(
				submitAnswer(deps.study, owner, courseId, {
					sessionId: session.id,
					itemId: itemOf('number-integer'),
					confidence: 2,
					answer: rawAnswer('number-integer', false)
				}).then((state) =>
					state.status === 'resolved' && state.verdict.attemptId === confirmed.verdict.attemptId
						? 0
						: 1
				)
			)
		).toBe(0);
	});

	it('checks the text that was confirmed, not the reading: a corrected or a wrong answer decides', async () => {
		const { view } = await photographed(owner, 'number-integer', { kind: 'math', latex: '7' });
		const wrong = await confirmAnswer(deps, owner, courseId, view.captureId, {
			confidence: 4,
			answer: rawAnswer('number-integer', false)
		});
		expect(wrong.status === 'resolved' && wrong.verdict.outcome).toBe('incorrect');
	});

	it('does not accept a confirmation before the reading exists, or one that is not an answer', async () => {
		const session = await startCheckSession(deps.study, owner, courseId);
		const view: CaptureView = await uploadCapture(
			deps,
			owner,
			courseId,
			uploadRequest(session.id, itemOf('number-integer'), [{ bytes: fixturePhoto() }])
		);
		const body = { confidence: 3, answer: rawAnswer('number-integer') };
		expect(await status(confirmAnswer(deps, owner, courseId, view.captureId, body))).toBe(409);

		const { view: read } = await photographed(owner, 'number-integer', {
			kind: 'math',
			latex: '7'
		});
		expect(
			await status(confirmAnswer(deps, owner, courseId, read.captureId, { confidence: 9 }))
		).toBe(400);
		expect(
			await status(
				confirmAnswer(deps, owner, courseId, read.captureId, {
					confidence: 3,
					answer: { latex: 'x' }
				})
			)
		).toBe(422);
		expect((await loadCapture(deps, owner, courseId, read.captureId)).attemptId).toBeNull();
	});

	it('resumes the capture of the task after a reload, and only for its owner', async () => {
		const { view, session, itemId } = await photographed(owner, 'number-fraction', {
			kind: 'math',
			latex: '1'
		});
		expect((await loadLatestCapture(deps, owner, session.id, itemId))?.captureId).toBe(
			view.captureId
		);
		expect(await loadLatestCapture(deps, member, session.id, itemId)).toBeNull();
	});
});
