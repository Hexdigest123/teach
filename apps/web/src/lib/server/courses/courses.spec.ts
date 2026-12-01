import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import { UPLOAD_LIMITS } from '@teach/core';
import { addCourseMember, createSkill, insertSourceDocument, listSourceDocuments } from '@teach/db';
import { createFilesystemDriver, sourceKey, ZipBuilder, type StorageDriver } from '@teach/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPerson, createTestAuth, type TestAuth, type TestPerson } from '../auth/testing.ts';
import { eventFor, thrownBy, type TestEvent } from '../settings/testing.ts';
import {
	archiveCourseAction,
	createCourseAction,
	loadCourseList,
	loadCourseDetails,
	updateCourseAction,
	type CourseDeps
} from './courses.ts';
import { loadDashboard, loadPracticeHub } from './dashboard.ts';
import { serveSourceFile } from './files.ts';
import { setSourceUploadHandler, type UploadedSource } from './parse-hook.ts';
import {
	classifySourceAction,
	loadSources,
	removeSourceAction,
	uploadSourcesAction,
	type FileOutcome,
	type SourceDeps
} from './sources.ts';

const text = (value: string) => new TextEncoder().encode(value);
const pdfBytes = (marker: string) => text(`%PDF-1.7\n% ${marker}\n%%EOF`);

interface Upload {
	name: string;
	bytes: Uint8Array;
	kind?: string;
	examRole?: string;
}

/** The event of a request that posts a form, with the person the test event was made for. */
async function postEvent(
	t: TestAuth,
	person: TestPerson | null,
	path: string,
	fields: Record<string, string> = {},
	uploads: Upload[] = []
): Promise<TestEvent> {
	const base = await eventFor(t, { person, path });
	const body = new FormData();
	for (const [name, value] of Object.entries(fields)) body.append(name, value);
	for (const upload of uploads) {
		body.append('file', new File([upload.bytes as BlobPart], upload.name));
		body.append('kind', upload.kind ?? '');
		body.append('examRole', upload.examRole ?? '');
	}
	const headers = new Headers(base.request.headers);
	return { ...base, request: new Request(base.url, { method: 'POST', headers, body }) };
}

const failure = (result: unknown) => result as { status: number; data: Record<string, unknown> };

async function statusOf(run: () => unknown): Promise<number | 'redirect' | 'ok'> {
	let result: unknown;
	const thrown = await thrownBy(async () => {
		result = await run();
	});
	if (thrown === undefined) return result instanceof Response && !result.ok ? result.status : 'ok';
	if (isRedirect(thrown)) return 'redirect';
	if (isHttpError(thrown)) return thrown.status;
	throw thrown instanceof Error ? thrown : new Error('Unexpected throw', { cause: thrown });
}

describe('courses, sources and the file route', () => {
	let t: TestAuth;
	let directory: string;
	let storage: StorageDriver;
	let courseDeps: CourseDeps;
	let sourceDeps: SourceDeps;
	const parsed: UploadedSource[] = [];

	let owner: TestPerson;
	let editor: TestPerson;
	let learner: TestPerson;
	let stranger: TestPerson;
	let courseId: string;
	let otherCourseId: string;

	/** What a person gets from the file route for one source of a course. */
	const fetchFile = async (person: TestPerson | null, id: string, docId: string) => {
		const event = await eventFor(t, { person, path: `/courses/${id}/files/${docId}` });
		return serveSourceFile({ db: t.database.db, storage }, event, id, docId);
	};

	/** Stores a file the way the upload does, for the tests that need a file of a given kind. */
	const addSource = async (
		forCourse: string,
		options: {
			name: string;
			kind: 'lecture' | 'exam' | 'sheet';
			examRole?: 'mock' | 'calibration' | 'practice';
		}
	) => {
		const bytes = pdfBytes(`${options.name}-${forCourse}`);
		const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))]
			.map((byte) => byte.toString(16).padStart(2, '0'))
			.join('');
		const key = sourceKey(forCourse, sha256, 'pdf');
		await storage.put(key, bytes);
		const { document } = await insertSourceDocument(t.database.db, {
			courseId: forCourse,
			kind: options.kind,
			examRole: options.kind === 'exam' ? (options.examRole ?? 'practice') : null,
			filename: options.name,
			mime: 'application/pdf',
			bytes: bytes.length,
			sha256,
			storageKey: key,
			uploadedBy: owner.id
		});
		return { document, bytes };
	};

	beforeAll(async () => {
		t = await createTestAuth();
		directory = await mkdtemp(join(tmpdir(), 'teach-courses-'));
		storage = createFilesystemDriver(directory);
		courseDeps = { db: t.database.db };
		sourceDeps = { db: t.database.db, storage };
		setSourceUploadHandler((source) => {
			parsed.push(source);
		});

		owner = await createPerson(t);
		editor = await createPerson(t);
		learner = await createPerson(t);
		stranger = await createPerson(t);

		const created = await thrownBy(async () =>
			createCourseAction(
				courseDeps,
				await postEvent(t, owner, '/courses/new', {
					title: 'Analysis 1',
					subject: 'Mathematics',
					locale: 'de',
					examDate: '2027-02-15'
				})
			)
		);
		expect(isRedirect(created)).toBe(true);
		const [mine] = (await loadCourseList(courseDeps, await eventFor(t, { person: owner }))).courses;
		courseId = mine.id;
		await addCourseMember(t.database.db, courseId, editor.id, 'editor');
		await addCourseMember(t.database.db, courseId, learner.id, 'learner');

		await thrownBy(async () =>
			createCourseAction(
				courseDeps,
				await postEvent(t, stranger, '/courses/new', { title: 'Biology', locale: 'en' })
			)
		);
		otherCourseId = (await loadCourseList(courseDeps, await eventFor(t, { person: stranger })))
			.courses[0].id;
	});
	afterAll(async () => {
		setSourceUploadHandler(undefined);
		await rm(directory, { recursive: true, force: true });
		await t.cleanup();
	});

	describe('creating and listing', () => {
		it('lists only the courses of the person who asks', async () => {
			const mine = await loadCourseList(courseDeps, await eventFor(t, { person: owner }));
			expect(mine.courses.map((course) => course.title)).toEqual(['Analysis 1']);
			expect(mine.courses[0]).toMatchObject({ role: 'owner', examDate: '2027-02-15' });
			const theirs = await loadCourseList(courseDeps, await eventFor(t, { person: stranger }));
			expect(theirs.courses.map((course) => course.title)).toEqual(['Biology']);
			expect(JSON.stringify(theirs)).not.toContain(courseId);
		});

		it('sends someone who is not signed in to the sign-in page', async () => {
			expect(
				await statusOf(async () => loadCourseList(courseDeps, await eventFor(t, { person: null })))
			).toBe('redirect');
			expect(
				await statusOf(async () =>
					createCourseAction(courseDeps, await postEvent(t, null, '/courses/new', { title: 'x' }))
				)
			).toBe('redirect');
		});

		it('says what is wrong with the form and creates nothing', async () => {
			const before = (await loadCourseList(courseDeps, await eventFor(t, { person: owner })))
				.courses.length;
			const cases: [Record<string, string>, string][] = [
				[{ title: '   ', locale: 'de' }, 'invalid_title'],
				[{ title: 'x'.repeat(121), locale: 'de' }, 'invalid_title'],
				[{ title: 'Fine', subject: 'y'.repeat(121), locale: 'de' }, 'invalid_subject'],
				[{ title: 'Fine', locale: 'fr' }, 'invalid_locale'],
				[{ title: 'Fine', locale: 'de', examDate: '2027-02-30' }, 'invalid_exam_date'],
				[{ title: 'Fine', locale: 'de', examDate: 'tomorrow' }, 'invalid_exam_date']
			];
			for (const [fields, problem] of cases) {
				const result = await createCourseAction(
					courseDeps,
					await postEvent(t, owner, '/courses/new', fields)
				);
				expect(failure(result).data.problem).toBe(problem);
			}
			const after = (await loadCourseList(courseDeps, await eventFor(t, { person: owner })))
				.courses;
			expect(after).toHaveLength(before);
		});
	});

	describe('the course details', () => {
		it('are for the owner; every other member gets none', async () => {
			await addSource(courseId, { name: 'script.pdf', kind: 'lecture' });
			const asOwner = await loadCourseDetails(
				courseDeps,
				await eventFor(t, { person: owner }),
				courseId
			);
			expect(asOwner).toMatchObject({ title: 'Analysis 1', status: 'draft' });
			for (const person of [editor, learner]) {
				expect(
					await loadCourseDetails(courseDeps, await eventFor(t, { person }), courseId)
				).toBeNull();
			}
		});

		it('is the same 404 for a person who is not a member and for a course that does not exist', async () => {
			const event = async (person: TestPerson | null) => eventFor(t, { person });
			const unknown = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
			expect(
				await statusOf(async () => loadCourseDetails(courseDeps, await event(stranger), courseId))
			).toBe(404);
			expect(
				await statusOf(async () => loadCourseDetails(courseDeps, await event(owner), unknown))
			).toBe(404);
			expect(
				await statusOf(async () => loadCourseDetails(courseDeps, await event(owner), 'not-an-id'))
			).toBe(404);
			expect(
				await statusOf(async () => loadCourseDetails(courseDeps, await event(null), courseId))
			).toBe('redirect');
		});
	});

	describe('the course home', () => {
		it('shows a member the lesson path of the course, a learner without its processing, and is a 404 for a stranger', async () => {
			// Two approved skills, and no task for either yet.
			const make = (slug: string, name: string) =>
				createSkill(t.database.db, { courseId, slug, name, status: 'approved' });
			const first = await make('home-first', 'First skill');
			const second = await make('home-second', 'Second skill');
			const asLearner = await loadDashboard(
				courseDeps,
				await eventFor(t, { person: learner }),
				courseId
			);
			expect(asLearner.processing).toBeNull();
			expect(asLearner.mayProcess).toBe(false);
			expect(asLearner.dueCount).toBeGreaterThanOrEqual(0);
			const skillIds = asLearner.path.units.flatMap((unit) => unit.skillIds);
			expect(asLearner.path.units.length).toBeGreaterThan(0);
			expect(skillIds).toEqual(expect.arrayContaining([first.id, second.id]));
			for (const unit of asLearner.path.units) {
				expect(unit.nodes.map((node) => node.kind)).toContain('review');
			}
			// Without tasks every lesson is in preparation: nothing to start, and the home says why.
			expect(asLearner.path.current).toBeNull();
			expect(asLearner.notice).toBe('preparing');
			expect(asLearner.progress).toEqual({ done: 0, total: 0 });
			const asOwner = await loadDashboard(
				courseDeps,
				await eventFor(t, { person: owner }),
				courseId
			);
			expect(asOwner.mayProcess).toBe(true);
			expect(asOwner.path.units.map((unit) => unit.id)).toEqual(
				asLearner.path.units.map((unit) => unit.id)
			);
			for (const [person, status] of [
				[stranger, 404],
				[null, 'redirect']
			] as const) {
				expect(
					await statusOf(async () =>
						loadDashboard(courseDeps, await eventFor(t, { person }), courseId)
					)
				).toBe(status);
			}
		});

		it('opens the practice hub to a member who may study, and is a 404 for a stranger', async () => {
			const hub = await loadPracticeHub(
				courseDeps,
				await eventFor(t, { person: learner, path: `/courses/${courseId}/practice` }),
				courseId
			);
			expect(hub.dueCount).toBe(0);
			// Nothing is learned yet, so there is nothing to strengthen.
			expect(hub.strengthen).toEqual([]);
			for (const [person, status] of [
				[stranger, 404],
				[null, 'redirect']
			] as const) {
				expect(
					await statusOf(async () =>
						loadPracticeHub(
							courseDeps,
							await eventFor(t, { person, path: `/courses/${courseId}/practice` }),
							courseId
						)
					)
				).toBe(status);
			}
		});
	});

	describe('renaming and archiving', () => {
		it('lets the owner change the course and nobody else', async () => {
			for (const [person, status] of [
				[editor, 403],
				[learner, 403],
				[stranger, 404],
				[null, 'redirect']
			] as const) {
				expect(
					await statusOf(async () =>
						updateCourseAction(
							courseDeps,
							await postEvent(t, person, `/courses/${courseId}`, {
								title: 'Hijacked',
								locale: 'de'
							}),
							courseId
						)
					)
				).toBe(status);
				expect(
					await statusOf(async () =>
						archiveCourseAction(
							courseDeps,
							await postEvent(t, person, `/courses/${courseId}`, { archived: 'true' }),
							courseId
						)
					)
				).toBe(status);
			}
			const unchanged = await loadCourseDetails(
				courseDeps,
				await eventFor(t, { person: owner }),
				courseId
			);
			expect(unchanged?.title).toBe('Analysis 1');
			expect(unchanged?.status).toBe('draft');

			const renamed = await updateCourseAction(
				courseDeps,
				await postEvent(t, owner, `/courses/${courseId}`, {
					title: 'Analysis I',
					subject: 'Maths',
					locale: 'en'
				}),
				courseId
			);
			expect(renamed).toEqual({ form: 'update', saved: true });
			const after = await loadCourseDetails(
				courseDeps,
				await eventFor(t, { person: owner }),
				courseId
			);
			expect(after).toMatchObject({ title: 'Analysis I', subject: 'Maths', locale: 'en' });

			await archiveCourseAction(
				courseDeps,
				await postEvent(t, owner, `/courses/${courseId}`, { archived: 'true' }),
				courseId
			);
			const list = await loadCourseList(courseDeps, await eventFor(t, { person: owner }));
			expect(list.courses).toEqual([]);
			expect(list.archived.map((course) => course.id)).toEqual([courseId]);
			await archiveCourseAction(
				courseDeps,
				await postEvent(t, owner, `/courses/${courseId}`, { archived: 'false' }),
				courseId
			);
			expect(
				(await loadCourseList(courseDeps, await eventFor(t, { person: owner }))).courses
			).toHaveLength(1);
		});
	});

	describe('the list of sources', () => {
		it('is for those who build the course: a learner gets 403, a stranger 404', async () => {
			const asOwner = await loadSources(sourceDeps, await eventFor(t, { person: owner }), courseId);
			expect(asOwner.sources.length).toBeGreaterThan(0);
			expect(JSON.stringify(asOwner)).not.toContain('storageKey');
			expect(JSON.stringify(asOwner)).not.toContain('sha256');
			expect(
				(await loadSources(sourceDeps, await eventFor(t, { person: editor }), courseId)).course.id
			).toBe(courseId);
			for (const [person, status] of [
				[learner, 403],
				[stranger, 404],
				[null, 'redirect']
			] as const) {
				expect(
					await statusOf(async () =>
						loadSources(sourceDeps, await eventFor(t, { person }), courseId)
					)
				).toBe(status);
			}
		});

		it('marks the held-out mock exam as not openable, for everyone', async () => {
			await addSource(courseId, { name: 'list-mock.pdf', kind: 'exam', examRole: 'mock' });
			for (const person of [owner, editor]) {
				const loaded = await loadSources(sourceDeps, await eventFor(t, { person }), courseId);
				const mock = loaded.sources.find((source) => source.filename === 'list-mock.pdf');
				expect(mock).toMatchObject({ kind: 'exam', examRole: 'mock', openable: false });
			}
		});
	});

	describe('the file route', () => {
		it('serves a lecture to the owner, an editor and a learner, byte for byte', async () => {
			const { document, bytes } = await addSource(courseId, {
				name: 'lecture-1.pdf',
				kind: 'lecture'
			});
			for (const person of [owner, editor, learner]) {
				const response = await fetchFile(person, courseId, document.id);
				expect(response.status).toBe(200);
				expect(response.headers.get('content-type')).toBe('application/pdf');
				expect(response.headers.get('x-content-type-options')).toBe('nosniff');
				expect(response.headers.get('cache-control')).toContain('no-store');
				expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
			}
		});

		it('refuses a person who is not a member, and someone who is not signed in', async () => {
			const { document } = await addSource(courseId, { name: 'lecture-2.pdf', kind: 'lecture' });
			expect(await statusOf(() => fetchFile(stranger, courseId, document.id))).toBe(404);
			expect(await statusOf(() => fetchFile(null, courseId, document.id))).toBe('redirect');
			// A member of the other course cannot reach it through their own course either.
			expect(await statusOf(() => fetchFile(stranger, otherCourseId, document.id))).toBe(404);
			expect(await statusOf(() => fetchFile(owner, otherCourseId, document.id))).toBe(404);
		});

		it('is a 404 for an id that is not one, and for one that nobody has', async () => {
			expect(await statusOf(() => fetchFile(owner, courseId, '../../etc/passwd'))).toBe(404);
			expect(
				await statusOf(() => fetchFile(owner, courseId, '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'))
			).toBe(404);
		});

		it('never serves a file with an exam role to a learner, and the mock exam to nobody', async () => {
			const roles = ['mock', 'calibration', 'practice'] as const;
			for (const role of roles) {
				const { document } = await addSource(courseId, {
					name: `exam-${role}.pdf`,
					kind: 'exam',
					examRole: role
				});
				// Same answer as for a file that is not there, so that it does not say what exists.
				expect(await statusOf(() => fetchFile(learner, courseId, document.id))).toBe(404);
				expect(await statusOf(() => fetchFile(stranger, courseId, document.id))).toBe(404);
				expect(await statusOf(() => fetchFile(null, courseId, document.id))).toBe('redirect');
				const manager = role === 'mock' ? 404 : 'ok';
				expect(await statusOf(() => fetchFile(owner, courseId, document.id))).toBe(manager);
				expect(await statusOf(() => fetchFile(editor, courseId, document.id))).toBe(manager);
			}
		});

		it('offers what is not a PDF or a picture as a download', async () => {
			const form = await postEvent(t, owner, `/courses/${courseId}/sources`, {}, [
				{ name: 'Hilfsfunktionen.py', bytes: text('def f():\n    return 1\n'), kind: 'code' }
			]);
			const result = (await uploadSourcesAction(sourceDeps, form, courseId)) as {
				outcomes: { status: string }[];
			};
			expect(result.outcomes[0]?.status).toBe('stored');
			const listed = await loadSources(sourceDeps, await eventFor(t, { person: owner }), courseId);
			const code = listed.sources.find((source) => source.filename === 'Hilfsfunktionen.py')!;
			const response = await fetchFile(owner, courseId, code.id);
			expect(response.headers.get('content-type')).toBe('application/octet-stream');
			expect(response.headers.get('content-disposition')).toMatch(/^attachment;/);
		});
	});

	describe('uploading', () => {
		const upload = (person: TestPerson | null, uploads: Upload[], id = courseId) =>
			postEvent(t, person, `/courses/${id}/sources`, {}, uploads).then((event) =>
				uploadSourcesAction(sourceDeps, event, id)
			);

		it('is refused for a learner, a stranger and someone who is not signed in, and stores nothing', async () => {
			const before = (await listSourceDocuments(t.database.db, courseId)).length;
			const attempt = { name: 'sneaky.pdf', bytes: pdfBytes('sneaky') };
			for (const [person, status] of [
				[learner, 403],
				[stranger, 404],
				[null, 'redirect']
			] as const) {
				expect(await statusOf(() => upload(person, [attempt]))).toBe(status);
			}
			expect(await listSourceDocuments(t.database.db, courseId)).toHaveLength(before);
		});

		it('stores each file as a source in state uploaded and tells the pipeline', async () => {
			parsed.length = 0;
			const result = (await upload(editor, [
				{ name: 'Skript.pdf', bytes: pdfBytes('skript'), kind: 'lecture' },
				{ name: 'Blatt 1.pdf', bytes: pdfBytes('blatt'), kind: 'sheet' }
			])) as { outcomes: { status: string }[] };
			expect(result.outcomes.map((outcome) => outcome.status)).toEqual(['stored', 'stored']);
			const documents = await listSourceDocuments(t.database.db, courseId);
			const skript = documents.find((document) => document.filename === 'Skript.pdf')!;
			expect(skript).toMatchObject({
				parseStatus: 'uploaded',
				mime: 'application/pdf',
				uploadedBy: editor.id
			});
			expect(skript.storageKey).toBe(sourceKey(courseId, skript.sha256, 'pdf'));
			expect(parsed.map((source) => source.documentId)).toContain(skript.id);
			expect(await storage.size(skript.storageKey)).toBe(skript.bytes);
		});

		it('says duplicate for the same bytes under another name, and stores them once', async () => {
			const bytes = pdfBytes('same');
			await upload(owner, [{ name: 'a.pdf', bytes, kind: 'lecture' }]);
			const again = (await upload(owner, [{ name: 'copy of a.pdf', bytes, kind: 'sheet' }])) as {
				outcomes: { status: string }[];
			};
			expect(again.outcomes[0]?.status).toBe('duplicate');
			const same = (await listSourceDocuments(t.database.db, courseId)).filter(
				(document) => document.filename === 'a.pdf' || document.filename === 'copy of a.pdf'
			);
			expect(same.map((document) => document.filename)).toEqual(['a.pdf']);
		});

		it('refuses a file on its own: wrong type, a name that lies, empty, too large', async () => {
			const result = failure(
				await upload(owner, [
					{ name: 'program.exe', bytes: new Uint8Array([0x4d, 0x5a, 0x90, 0]) },
					{ name: 'photo.png', bytes: pdfBytes('really a pdf') },
					{ name: 'empty.pdf', bytes: new Uint8Array() },
					{ name: 'huge.md', bytes: new Uint8Array(UPLOAD_LIMITS.maxFileBytes + 1).fill(97) }
				])
			);
			expect(result.status).toBe(400);
			expect(result.data.outcomes).toEqual([
				{ name: 'program.exe', status: 'refused', problem: 'unsupported_type' },
				{ name: 'photo.png', status: 'refused', problem: 'type_mismatch' },
				{ name: 'empty.pdf', status: 'refused', problem: 'empty' },
				{ name: 'huge.md', status: 'refused', problem: 'too_large' }
			]);
		});

		it('stores the good files of an upload next to a bad one', async () => {
			const result = (await upload(owner, [
				{ name: 'bad.exe', bytes: new Uint8Array([0x4d, 0x5a]) },
				{ name: 'good.md', bytes: text('# A note\n'), kind: 'lecture' }
			])) as { outcomes: { status: string }[] };
			expect(result.outcomes.map((outcome) => outcome.status)).toEqual(['refused', 'stored']);
		});

		it('unpacks a zip archive into one source per file, kinds by path, without its clutter', async () => {
			parsed.length = 0;
			const inner = new ZipBuilder();
			inner.add('notes.md', text('# Notes on clustering\n'));
			const zip = new ZipBuilder();
			zip.add('Aufgabenstellung_Clustering.pdf', pdfBytes('clustering'));
			zip.add('exercise/run_kmeans.py', text('# TODO: implement k-means\n'));
			zip.add('solution/run_kmeans.py', text('def kmeans(x):\n    return x\n'));
			zip.add('data/data.csv', text('x,y\n1,2\n'));
			zip.add('__MACOSX/._data.csv', new Uint8Array([0, 5, 22, 7]));
			zip.add('exercise/.DS_Store', new Uint8Array([0, 0, 0, 1]));
			zip.add('solution/__pycache__/run.cpython-39.pyc', new Uint8Array([0x61, 0x0d]));
			zip.add('extra/more.zip', inner.finish());
			zip.add('tool.exe', new Uint8Array([0x4d, 0x5a]));

			const result = (await upload(owner, [
				{ name: 'Clustering.zip', bytes: zip.finish(), kind: 'lecture' }
			])) as { outcomes: FileOutcome[] };
			const stored = (name: string, kind: string) => ({
				name: `Clustering/${name}`,
				status: 'stored',
				kind,
				examRole: null
			});
			expect(result.outcomes).toEqual([
				stored('Aufgabenstellung_Clustering.pdf', 'sheet'),
				stored('exercise/run_kmeans.py', 'sheet'),
				stored('solution/run_kmeans.py', 'solution'),
				stored('data/data.csv', 'lecture'),
				stored('extra/more/notes.md', 'lecture'),
				{ name: 'Clustering/tool.exe', status: 'refused', problem: 'unsupported_type' }
			]);

			const documents = await listSourceDocuments(t.database.db, courseId);
			const solution = documents.find(
				(document) => document.filename === 'Clustering/solution/run_kmeans.py'
			);
			expect(solution).toMatchObject({
				kind: 'solution',
				mime: 'text/x-python',
				parseStatus: 'uploaded'
			});
			expect(
				documents.filter(
					(document) => document.filename.endsWith('.zip') || document.filename.includes('MACOSX')
				)
			).toEqual([]);
			expect(parsed).toHaveLength(5);
		});

		it('gives the exams of one archive one role, and refuses an archive that holds nothing or is broken', async () => {
			const fresh = await createCourseFor(owner, 'Archived exams');
			const exams = new ZipBuilder();
			exams.add('Klausur 2023/Aufgaben.pdf', pdfBytes('exam tasks'));
			exams.add('Klausur 2023/Lösung.pdf', pdfBytes('exam solution'));
			const clutter = new ZipBuilder();
			clutter.add('__MACOSX/._a.pdf', new Uint8Array([1]));
			const result = (await upload(
				owner,
				[
					{ name: 'Altklausuren.zip', bytes: exams.finish(), kind: 'exam' },
					{ name: 'clutter.zip', bytes: clutter.finish() },
					{ name: 'broken.zip', bytes: new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]) }
				],
				fresh
			)) as { outcomes: FileOutcome[] };
			expect(result.outcomes).toEqual([
				{
					name: 'Altklausuren/Klausur 2023/Aufgaben.pdf',
					status: 'stored',
					kind: 'exam',
					examRole: 'mock'
				},
				{
					name: 'Altklausuren/Klausur 2023/Lösung.pdf',
					status: 'stored',
					kind: 'exam',
					examRole: 'mock'
				},
				{ name: 'clutter.zip', status: 'refused', problem: 'empty' },
				{ name: 'broken.zip', status: 'refused', problem: 'invalid_file' }
			]);
		});

		it('refuses too many files at once, and an upload without files', async () => {
			const many = Array.from({ length: UPLOAD_LIMITS.maxFiles + 1 }, (_, index) => ({
				name: `n${index}.md`,
				bytes: text(`note ${index}`)
			}));
			expect(failure(await upload(owner, many)).data.refusal).toBe('too_many_files');
			expect(failure(await upload(owner, [])).data.refusal).toBe('no_files');
		});

		it('recommends the role of each old exam, and keeps the one that was chosen', async () => {
			const fresh = await createCourseFor(owner, 'Exams');
			const first = (await upload(
				owner,
				[
					{ name: 'Klausur 2023.pdf', bytes: pdfBytes('k1'), kind: 'exam' },
					{ name: 'Klausur 2024.pdf', bytes: pdfBytes('k2'), kind: 'exam' },
					{ name: 'Klausur 2025.pdf', bytes: pdfBytes('k3'), kind: 'exam' },
					{ name: 'Klausur 2022.pdf', bytes: pdfBytes('k4'), kind: 'exam', examRole: 'calibration' }
				],
				fresh
			)) as { outcomes: { status: string; examRole?: string }[] };
			expect(first.outcomes.map((outcome) => outcome.examRole)).toEqual([
				'mock',
				'practice',
				'calibration',
				'calibration'
			]);
		});

		it('keeps a lecture from having an exam role, whatever the form says', async () => {
			await upload(owner, [
				{ name: 'lecture-role.md', bytes: text('# L'), kind: 'lecture', examRole: 'mock' }
			]);
			const document = (await listSourceDocuments(t.database.db, courseId)).find(
				(entry) => entry.filename === 'lecture-role.md'
			);
			expect(document).toMatchObject({ kind: 'lecture', examRole: null });
		});

		/** A second course of the same owner, to keep the role counts apart. */
		async function createCourseFor(person: TestPerson, title: string): Promise<string> {
			await thrownBy(async () =>
				createCourseAction(
					courseDeps,
					await postEvent(t, person, '/courses/new', { title, locale: 'de' })
				)
			);
			const list = await loadCourseList(courseDeps, await eventFor(t, { person }));
			return list.courses.find((course) => course.title === title)!.id;
		}
	});

	describe('classifying and removing', () => {
		it('lets the owner and an editor classify, refuses a learner and a stranger', async () => {
			const { document } = await addSource(courseId, { name: 'to-classify.pdf', kind: 'lecture' });
			const classify = (person: TestPerson | null, fields: Record<string, string>, id = courseId) =>
				postEvent(t, person, `/courses/${id}/sources`, { documentId: document.id, ...fields }).then(
					(event) => classifySourceAction(sourceDeps, event, id)
				);
			for (const [person, status] of [
				[learner, 403],
				[stranger, 404],
				[null, 'redirect']
			] as const) {
				expect(await statusOf(() => classify(person, { kind: 'solution' }))).toBe(status);
			}
			// The id of a source of another course is not found in the course of the person.
			expect(failure(await classify(stranger, { kind: 'solution' }, otherCourseId)).status).toBe(
				404
			);

			await classify(editor, { kind: 'exam', examRole: 'calibration' });
			let now = (await listSourceDocuments(t.database.db, courseId)).find(
				(d) => d.id === document.id
			);
			expect(now).toMatchObject({ kind: 'exam', examRole: 'calibration' });
			// An exam without a chosen role gets the recommendation; leaving "exam" clears the role.
			await classify(owner, { kind: 'exam' });
			now = (await listSourceDocuments(t.database.db, courseId)).find((d) => d.id === document.id);
			expect(now?.examRole).not.toBeNull();
			await classify(owner, { kind: 'sheet', examRole: 'mock' });
			now = (await listSourceDocuments(t.database.db, courseId)).find((d) => d.id === document.id);
			expect(now).toMatchObject({ kind: 'sheet', examRole: null });
			expect(failure(await classify(owner, { kind: 'bogus' })).data.problem).toBe('invalid_source');
		});

		it('removes a source and its file for those who build the course only', async () => {
			const { document } = await addSource(courseId, { name: 'to-remove.pdf', kind: 'lecture' });
			const remove = (person: TestPerson | null, docId: string, id = courseId) =>
				postEvent(t, person, `/courses/${id}/sources`, { documentId: docId }).then((event) =>
					removeSourceAction(sourceDeps, event, id)
				);
			expect(await statusOf(() => remove(learner, document.id))).toBe(403);
			expect(await statusOf(() => remove(stranger, document.id))).toBe(404);
			expect(failure(await remove(stranger, document.id, otherCourseId)).status).toBe(404);
			expect(await storage.size(document.storageKey)).toBe(document.bytes);

			await remove(editor, document.id);
			expect(await storage.size(document.storageKey)).toBeNull();
			expect(await statusOf(() => fetchFile(owner, courseId, document.id))).toBe(404);
		});
	});

	it('integration: creates a course, uploads a file, reads it back as the owner, refuses another person and refuses an exam file to a learner', async () => {
		const fresh = await thrownBy(async () =>
			createCourseAction(
				courseDeps,
				await postEvent(t, owner, '/courses/new', { title: 'Integration', locale: 'en' })
			)
		);
		expect(isRedirect(fresh)).toBe(true);
		const id = (
			await loadCourseList(courseDeps, await eventFor(t, { person: owner }))
		).courses.find((course) => course.title === 'Integration')!.id;
		expect((fresh as { location: string }).location).toBe(`/courses/${id}/sources`);
		await addCourseMember(t.database.db, id, learner.id, 'learner');

		const lecture = pdfBytes('integration lecture');
		const exam = pdfBytes('integration exam');
		const outcome = (await uploadSourcesAction(
			sourceDeps,
			await postEvent(t, owner, `/courses/${id}/sources`, {}, [
				{ name: 'Skript.pdf', bytes: lecture, kind: 'lecture' },
				{ name: 'Klausur.pdf', bytes: exam, kind: 'exam', examRole: 'practice' }
			]),
			id
		)) as { outcomes: { status: string }[] };
		expect(outcome.outcomes.map((entry) => entry.status)).toEqual(['stored', 'stored']);

		const listed = (await loadSources(sourceDeps, await eventFor(t, { person: owner }), id))
			.sources;
		const lectureId = listed.find((source) => source.filename === 'Skript.pdf')!.id;
		const examId = listed.find((source) => source.filename === 'Klausur.pdf')!.id;
		expect(listed.every((source) => source.parseStatus === 'uploaded')).toBe(true);

		const own = await fetchFile(owner, id, lectureId);
		expect(own.status).toBe(200);
		expect(new Uint8Array(await own.arrayBuffer())).toEqual(lecture);
		expect(await statusOf(() => fetchFile(stranger, id, lectureId))).toBe(404);
		expect((await fetchFile(learner, id, lectureId)).status).toBe(200);
		expect(await statusOf(() => fetchFile(learner, id, examId))).toBe(404);
		expect((await fetchFile(owner, id, examId)).status).toBe(200);
	});
});
