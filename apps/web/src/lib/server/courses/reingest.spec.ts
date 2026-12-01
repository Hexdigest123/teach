import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	addCourseMember,
	createCourseWithOwner,
	createSkill,
	insertSourceDocument,
	listSkills,
	listSourceDocuments,
	savePages
} from '@teach/db';
import { createFilesystemDriver, sourceKey, type StorageDriver } from '@teach/storage';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EventAudit } from '../auth/audit.ts';
import { createPerson, createTestAuth, type TestAuth, type TestPerson } from '../auth/testing.ts';
import { eventFor, thrownBy, type TestEvent } from '../settings/testing.ts';
import { reingestCourseAction, type ReingestDeps } from './reingest.ts';

async function postEvent(
	t: TestAuth,
	person: TestPerson | null,
	path: string,
	fields: Record<string, string>
): Promise<TestEvent> {
	const base = await eventFor(t, { person, path });
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.append(name, value);
	return { ...base, request: new Request(base.url, { method: 'POST', body }) };
}

async function statusOf(run: () => unknown): Promise<number | 'redirect' | 'ok'> {
	const thrown = await thrownBy(async () => {
		await run();
	});
	if (thrown === undefined) return 'ok';
	if (isRedirect(thrown)) return 'redirect';
	if (isHttpError(thrown)) return thrown.status;
	throw thrown instanceof Error ? thrown : new Error('Unexpected throw', { cause: thrown });
}

describe('re-ingesting a course from its settings', () => {
	let t: TestAuth;
	let directory: string;
	let storage: StorageDriver;
	let deps: ReingestDeps;
	const queued: { kind: string; input: unknown }[] = [];
	const audited: EventAudit[] = [];

	let owner: TestPerson;
	let editor: TestPerson;
	let learner: TestPerson;
	let stranger: TestPerson;
	let courseId: string;
	let fileKey: string;
	let pageKey: string;

	const skillCount = async () => (await listSkills(t.database.db, courseId)).length;

	beforeAll(async () => {
		t = await createTestAuth();
		directory = await mkdtemp(join(tmpdir(), 'teach-reingest-'));
		storage = createFilesystemDriver(directory);
		deps = {
			db: t.database.db,
			storage,
			enqueue: (kind, input) => {
				queued.push({ kind, input });
				return Promise.resolve();
			},
			audit: (_event, entry) => {
				audited.push(entry);
				return Promise.resolve();
			}
		};
		owner = await createPerson(t);
		editor = await createPerson(t);
		learner = await createPerson(t);
		stranger = await createPerson(t);

		const db = t.database.db;
		const course = await createCourseWithOwner(db, { ownerId: owner.id, title: 'Statistik' });
		courseId = course.id;
		await addCourseMember(db, courseId, editor.id, 'editor');
		await addCourseMember(db, courseId, learner.id, 'learner');

		const sha256 = 'b'.repeat(64);
		fileKey = sourceKey(courseId, sha256, 'pdf');
		pageKey = `courses/${courseId}/sources/${sha256}/pages/1.png`;
		await storage.put(fileKey, new TextEncoder().encode('%PDF-1.7\n%%EOF'));
		await storage.put(pageKey, new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
		const { document } = await insertSourceDocument(db, {
			courseId,
			kind: 'lecture',
			filename: 'lecture.pdf',
			mime: 'application/pdf',
			bytes: 14,
			sha256,
			storageKey: fileKey,
			uploadedBy: owner.id
		});
		await savePages(db, document, [
			{
				number: 1,
				markdown: 'Page',
				textLayer: 'Page',
				confidence: 1,
				method: 'text-layer',
				needsReview: false,
				imageKey: pageKey
			}
		]);
		await createSkill(db, { courseId, slug: 'mean', name: 'Mean', status: 'approved' });
	});
	afterAll(async () => {
		await rm(directory, { recursive: true, force: true });
		await t.cleanup();
	});

	it('lets only the owner re-ingest, and only with the title typed', async () => {
		for (const [person, status] of [
			[editor, 403],
			[learner, 403],
			[stranger, 404],
			[null, 'redirect']
		] as const) {
			expect(
				await statusOf(async () =>
					reingestCourseAction(
						deps,
						await postEvent(t, person, `/courses/${courseId}/settings`, { title: 'Statistik' }),
						courseId
					)
				)
			).toBe(status);
		}
		const refused = (await reingestCourseAction(
			deps,
			await postEvent(t, owner, `/courses/${courseId}/settings`, { title: 'Statistics' }),
			courseId
		)) as unknown as { status: number; data: Record<string, unknown> };
		expect(refused.status).toBe(400);
		expect(refused.data).toEqual({ form: 'reingest', problem: 'confirmation' });
		expect(await skillCount()).toBe(1);
		expect(queued).toEqual([]);
	});

	it('removes the content, deletes the page images, keeps the file and queues it again', async () => {
		const result = await reingestCourseAction(
			deps,
			await postEvent(t, owner, `/courses/${courseId}/settings`, { title: ' Statistik ' }),
			courseId
		);
		expect(result).toEqual({ form: 'reingest', queued: 1, queueFailed: 0 });
		expect(await skillCount()).toBe(0);

		const [document] = await listSourceDocuments(t.database.db, courseId);
		expect(document.parseStatus).toBe('uploaded');
		expect(queued).toEqual([
			{
				kind: 'ingest.parse',
				input: { courseId, documentId: document.id, sha256: document.sha256 }
			}
		]);
		await expect(storage.read(pageKey)).rejects.toThrow();
		expect(await storage.read(fileKey)).toBeDefined();
		expect(audited).toMatchObject([
			{ action: 'course.reingest', entityType: 'course', entityId: courseId }
		]);
	});
});
