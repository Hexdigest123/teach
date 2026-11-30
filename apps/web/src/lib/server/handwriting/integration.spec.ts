import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isHttpError } from '@sveltejs/kit';
import { findAttemptAsset, findAttempt, schema, type JobRun } from '@teach/db';
import { m2Items, seedM2Course } from '@teach/db/seeds';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { outputFromDraft } from '@teach/handwriting';
import { contains, withPhoneExif } from '../../../../../../packages/handwriting/src/testing.ts';
import { handwritingRetention, handwritingTranscribe } from '@teach/jobs';
import { createGateway, type ModelRequest } from '@teach/llm';
import { memoryStore, stubProvider } from '@teach/llm/testing';
import { createFilesystemDriver, type StorageDriver } from '@teach/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	createRetentionHandler,
	createTranscribeHandler
} from '../../../../../worker/src/handlers/handwriting.ts';
import { silentLogger } from '../../../../../worker/src/log.ts';
import { createProcessor } from '../../../../../worker/src/process.ts';
import { insertRun } from '../../../../../worker/src/testing/support.ts';
import { gatewayVision } from '@teach/handwriting';
import { rawAnswer } from '../study/raw-answers.ts';
import { startCheckSession } from '../study/service.ts';
import { confirmAnswer, loadCapture, readCapturePage, uploadCapture } from './service.ts';
import type { HandwritingDeps } from './service.ts';
import { fixturePhoto, studyDeps, uploadRequest } from './testing.ts';

// M7 integration test: a fixture photo with the metadata of a phone is uploaded, the job reads it
// through the gateway with a stub vision provider, the learner confirms the reading, the answer
// gets its verdict from the route of a typed one, and the retention job removes the photo after
// the retention time, on a fake clock. A real vision provider is OPEN: there is no key here.

const day = 24 * 60 * 60 * 1000;

describe('a photographed answer, from the upload to the removal of the photo', () => {
	let database: TestDatabase;
	let directory: string;
	let storage: StorageDriver;

	beforeAll(async () => {
		database = await createTestDatabase();
		directory = await mkdtemp(join(tmpdir(), 'teach-photo-itest-'));
		storage = createFilesystemDriver(directory);
	});
	afterAll(async () => {
		await database.drop();
		await rm(directory, { recursive: true, force: true });
	});

	it('is read, confirmed, checked like a typed answer, and its photo is removed after 90 days', async () => {
		const { db } = database;
		const [learner] = await db
			.insert(schema.user)
			.values({ name: 'Learner', email: 'learner@example.org' })
			.returning();
		const { course, itemIds } = await seedM2Course(db, learner.id);
		const itemId = itemIds[m2Items.findIndex((item) => item.key === 'number-integer')];
		const queued: { captureId: string }[] = [];
		const deps: HandwritingDeps = {
			db,
			storage,
			study: studyDeps(db),
			enqueueTranscribe: (target) => {
				queued.push(target);
				return Promise.resolve();
			}
		};

		// 1. The upload: a phone picture held on its side, with position, time and device in it.
		const session = await startCheckSession(deps.study, learner, course.id);
		const phone = withPhoneExif(fixturePhoto(), 6);
		expect(contains(phone, 'GPS-LATITUDE')).toBe(true);
		const uploaded = await uploadCapture(
			deps,
			learner,
			course.id,
			uploadRequest(session.id, itemId, [{ bytes: phone }])
		);
		expect(uploaded.status).toBe('pending');
		expect(queued).toEqual([expect.objectContaining({ captureId: uploaded.captureId })]);
		const asset = await findAttemptAsset(db, uploaded.captureId);
		const key = asset!.storageKey!;
		const stored = await storage.read(key);
		for (const secret of ['GPS-LATITUDE', 'SECRET-PHONE-MAKE', '2026:11:30']) {
			expect(contains(stored, secret)).toBe(false);
		}

		// 2. The reading: the vision slot of the gateway, answered by a stub provider.
		const seen: ModelRequest[] = [];
		const provider = stubProvider((request) => {
			seen.push(request);
			return {
				text: JSON.stringify(outputFromDraft({ kind: 'math', latex: '7' }, ['answer'])),
				usage: { inputTokens: 50, outputTokens: 10 },
				finishReason: 'stop'
			};
		});
		const store = memoryStore({ slots: { vision: { model: 'stub-vision' } } });
		const gateway = createGateway({ store, adapterFor: () => provider });
		const events: { run: JobRun; type: string }[] = [];
		const process = (definitions: object, handlers: object, now?: () => Date) =>
			createProcessor({
				db,
				definitions: definitions as never,
				handlers: handlers as never,
				log: silentLogger,
				now,
				publish: (run, type) => {
					events.push({ run, type });
					return Promise.resolve();
				}
			});
		const transcribe = process(
			{ [handwritingTranscribe.kind]: handwritingTranscribe },
			{
				[handwritingTranscribe.kind]: createTranscribeHandler({
					vision: (_, target) =>
						gatewayVision(gateway, {
							userId: target.userId,
							courseId: target.courseId,
							entityKind: 'attempt_asset',
							entityId: target.captureId
						}),
					storage: () => storage
				})
			}
		);
		const reading = await insertRun(
			database,
			handwritingTranscribe,
			{ captureId: uploaded.captureId },
			{ entityId: uploaded.captureId, userId: learner.id }
		);
		await transcribe({ data: { jobRunId: reading.id }, attemptsMade: 0, opts: { attempts: 3 } });

		const image = seen[0].messages[0].content;
		expect(Array.isArray(image) && image.some((part) => part.type === 'image')).toBe(true);
		expect(seen[0].system).toContain('Never correct anything');
		expect(store.calls[0]).toMatchObject({ role: 'vision', userId: learner.id });
		expect(events.some((event) => event.type === 'job.succeeded')).toBe(true);

		const read = await loadCapture(deps, learner, course.id, uploaded.captureId);
		expect(read.status).toBe('done');
		expect(read.transcription?.answer?.text).toBe('7');
		expect(read.transcription?.regions.map((region) => region.path)).toEqual(['answer']);

		// 3. The confirmation: the text in the input is checked on the route of a typed answer.
		const verdict = await confirmAnswer(deps, learner, course.id, uploaded.captureId, {
			confidence: 3,
			answer: rawAnswer('number-integer')
		});
		if (verdict.status !== 'resolved') throw new Error('expected a verdict');
		expect(verdict.verdict).toMatchObject({ outcome: 'correct', source: 'cas' });
		const attempt = await findAttempt(db, verdict.verdict.attemptId);
		expect(attempt).toMatchObject({
			userId: learner.id,
			itemId,
			studySessionId: session.id,
			mode: 'check',
			outcome: 'correct'
		});
		const confirmed = await findAttemptAsset(db, uploaded.captureId);
		expect(confirmed?.attemptId).toBe(attempt!.id);
		expect(confirmed?.confirmedAt).not.toBeNull();
		expect(confirmed?.transcriptionMd).toBe('$7$');

		// 4. The retention job, on a fake clock that starts the day of the confirmation.
		const retention = (now: Date) =>
			process(
				{ [handwritingRetention.kind]: handwritingRetention },
				{
					[handwritingRetention.kind]: createRetentionHandler({
						storage: () => storage,
						now: () => now,
						retentionDays: () => undefined
					})
				},
				() => now
			);
		const runRetention = async (now: Date) => {
			const run = await insertRun(database, handwritingRetention, {
				day: now.toISOString().slice(0, 10)
			});
			await retention(now)({ data: { jobRunId: run.id }, attemptsMade: 0, opts: { attempts: 3 } });
		};

		const confirmedAt = confirmed!.confirmedAt!.getTime();
		await runRetention(new Date(confirmedAt + 89 * day));
		expect((await findAttemptAsset(db, uploaded.captureId))?.storageKey).toBe(key);
		expect(await storage.size(key)).not.toBeNull();
		await expect(
			readCapturePage(deps, learner, course.id, uploaded.captureId, '0')
		).resolves.toMatchObject({
			mediaType: 'image/jpeg'
		});

		await runRetention(new Date(confirmedAt + 91 * day));
		const removed = await findAttemptAsset(db, uploaded.captureId);
		expect(removed?.storageKey).toBeNull();
		expect(removed?.photoRemovedAt).not.toBeNull();
		expect(await storage.size(key)).toBeNull();
		// Only the transcription remains, and the photo cannot be asked for any more.
		expect(removed?.transcriptionMd).toBe('$7$');
		const gone = await readCapturePage(deps, learner, course.id, uploaded.captureId, '0').catch(
			(error: unknown) => error
		);
		expect(isHttpError(gone) && gone.status).toBe(404);
		const view = await loadCapture(deps, learner, course.id, uploaded.captureId);
		expect(view.pages).toEqual([{ page: 0, available: false }]);
	});
});
