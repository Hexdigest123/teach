import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isHttpError, isRedirect } from '@sveltejs/kit';
import {
	addCourseMember,
	createCourseWithOwner,
	createSkill,
	insertJobRun,
	insertSourceDocument,
	markJobRunFailed,
	saveChunks,
	saveMappingAndWeights,
	savePages,
	saveTasks,
	schema,
	type SourceChunk
} from '@teach/db';
import { createFilesystemDriver } from '@teach/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPerson, createTestAuth, type TestAuth, type TestPerson } from '../auth/testing.ts';
import { eventFor, thrownBy } from '../settings/testing.ts';
import { loadProcessing, retryJobAction } from '../processing/processing.ts';
import type { ReviewDeps } from './deps.ts';
import { graphEditAction, loadGraphReview } from './graph.ts';
import { loadMappingReview, loadWeights, remapAction, setPrimarySkillAction } from './mapping.ts';
import { correctPageAction, loadParsePreview, servePageImage } from './pages.ts';

// The review screens against a real database: who may open them, that the held-out exam is on
// none of them (not its tasks, not its passages, not its pages), and what the edits do. The
// whole run with a worker and a server is `apps/worker/src/review.itest.ts`.

const secret = 'SECRET-MOCK-TEXT';

const queued: { kind: string; input: Record<string, unknown> }[] = [];

async function outcome(run: () => unknown): Promise<number | 'redirect' | 'ok'> {
	let result: unknown;
	const thrown = await thrownBy(async () => {
		result = await run();
	});
	if (thrown === undefined) {
		const failure = result as { status?: number } | undefined;
		return typeof failure?.status === 'number' && failure.status >= 400 ? failure.status : 'ok';
	}
	if (isRedirect(thrown)) return 'redirect';
	if (isHttpError(thrown)) return thrown.status;
	throw thrown instanceof Error ? thrown : new Error('Unexpected throw', { cause: thrown });
}

describe('the review screens', () => {
	let t: TestAuth;
	let directory: string;
	let deps: ReviewDeps;
	let owner: TestPerson;
	let editor: TestPerson;
	let learner: TestPerson;
	let stranger: TestPerson;
	let courseId: string;
	let lectureId: string;
	let mockId: string;
	let skillA: string;
	let skillB: string;
	let skillC: string;
	let lectureChunk: SourceChunk;
	let sheetTaskId: string;

	const at = (person: TestPerson | null, path: string, form?: Record<string, string>) =>
		eventFor(t, { person, path, form });

	async function upload(
		name: string,
		kind: 'lecture' | 'sheet' | 'exam',
		examRole: 'mock' | null,
		hash: string
	) {
		const { document } = await insertSourceDocument(t.database.db, {
			courseId,
			kind,
			examRole,
			filename: name,
			mime: 'application/pdf',
			bytes: 10,
			sha256: hash.repeat(64).slice(0, 64),
			storageKey: `courses/${courseId}/${name}`,
			uploadedBy: owner.id
		});
		await t.database.pool.query(
			"update source_document set parse_status = 'parsed', page_count = 2 where id = $1",
			[document.id]
		);
		return document;
	}

	beforeAll(async () => {
		t = await createTestAuth();
		directory = await mkdtemp(join(tmpdir(), 'teach-review-'));
		deps = {
			db: t.database.db,
			storage: createFilesystemDriver(directory),
			enqueue: (kind, input) => {
				queued.push({ kind, input: input as Record<string, unknown> });
				return Promise.resolve({ outcome: 'queued' as const });
			}
		};
		owner = await createPerson(t);
		editor = await createPerson(t);
		learner = await createPerson(t);
		stranger = await createPerson(t);
		courseId = (await createCourseWithOwner(t.database.db, { ownerId: owner.id, title: 'Algebra' }))
			.id;
		await addCourseMember(t.database.db, courseId, editor.id, 'editor');
		await addCourseMember(t.database.db, courseId, learner.id, 'learner');

		const lecture = await upload('lecture.pdf', 'lecture', null, 'a');
		const sheet = await upload('sheet.pdf', 'sheet', null, 'b');
		const mock = await upload('exam.pdf', 'exam', 'mock', 'c');
		lectureId = lecture.id;
		mockId = mock.id;

		for (const [doc, text] of [
			[lecture, 'The lecture explains eigenvalues.'],
			[mock, `${secret} page`]
		] as const) {
			await savePages(t.database.db, doc, [
				{
					number: 1,
					markdown: text,
					textLayer: null,
					confidence: 0.5,
					method: 'vision',
					needsReview: true,
					imageKey: null
				}
			]);
		}
		await saveChunks(t.database.db, lecture, [
			{
				ordinal: 1,
				pageFrom: 1,
				pageTo: 1,
				kind: 'text',
				contentMd: 'Lecture passage about eigenvalues',
				contentHash: 'h1',
				embedding: null
			}
		]);
		await saveChunks(t.database.db, mock, [
			{
				ordinal: 1,
				pageFrom: 1,
				pageTo: 1,
				kind: 'text',
				contentMd: `${secret} passage`,
				contentHash: 'h2',
				embedding: null
			}
		]);
		const chunks = await t.database.db.select().from(schema.sourceChunk);
		lectureChunk = chunks.find((c) => c.documentId === lecture.id)!;
		const mockChunk = chunks.find((c) => c.documentId === mock.id)!;

		await saveTasks(t.database.db, sheet, [
			{
				ordinal: 1,
				role: 'task',
				parentOrdinal: null,
				label: '1',
				promptMd: 'Sheet task one',
				solutionMd: null,
				points: 4,
				pageFrom: 1,
				pageTo: 1,
				paired: null
			}
		]);
		await saveTasks(t.database.db, mock, [
			{
				ordinal: 1,
				role: 'task',
				parentOrdinal: null,
				label: '1',
				promptMd: `${secret} task`,
				solutionMd: null,
				points: 10,
				pageFrom: 1,
				pageTo: 1,
				paired: null
			}
		]);

		const make = async (slug: string, name: string, chunkIds: string[]) => {
			const row = await createSkill(t.database.db, { courseId, slug, name });
			await t.database.pool.query('update skill set origin = $1::jsonb where id = $2', [
				JSON.stringify({ schema_version: 1, chunk_ids: chunkIds }),
				row.id
			]);
			return row.id;
		};
		// The first skill points at the passage of the held-out exam as well.
		skillA = await make('eigenvalues', 'Eigenvalues', [lectureChunk.id, mockChunk.id]);
		skillB = await make('eigenspaces', 'Eigenspaces', [lectureChunk.id]);
		skillC = await make('no-source', 'No source', []);

		const tasks = await t.database.db.select().from(schema.sourceTask);
		sheetTaskId = tasks.find((task) => task.documentId === sheet.id)!.id;
		const mockTaskId = tasks.find((task) => task.documentId === mock.id)!.id;
		await saveMappingAndWeights(
			t.database.db,
			courseId,
			[
				{ sourceTaskId: sheetTaskId, skillId: skillA, role: 'primary', share: 1 },
				{ sourceTaskId: mockTaskId, skillId: skillA, role: 'primary', share: 1 }
			],
			new Map([[skillA, 0.8]])
		);
	});

	afterAll(async () => {
		await rm(directory, { recursive: true, force: true });
		await t.cleanup();
	});

	it('opens for the owner and the editor, and for nobody else', async () => {
		const calls: [string, (person: TestPerson | null) => Promise<unknown>][] = [
			['graph', async (p) => loadGraphReview(deps, await at(p, `/x?skill=${skillA}`), courseId)],
			['mapping', async (p) => loadMappingReview(deps, await at(p, '/x'), courseId)],
			['weights', async (p) => loadWeights(deps, await at(p, '/x'), courseId)],
			['processing', async (p) => loadProcessing(deps, await at(p, '/x'), courseId)],
			['preview', async (p) => loadParsePreview(deps, await at(p, '/x'), courseId, lectureId)],
			['image', async (p) => servePageImage(deps, await at(p, '/x'), courseId, lectureId, '1')],
			[
				'rename',
				async (p) =>
					graphEditAction(
						deps,
						await at(p, '/x', { skill: skillC, name: 'No source' }),
						courseId,
						'rename'
					)
			],
			[
				'approveAll',
				async (p) => graphEditAction(deps, await at(p, '/x', {}), courseId, 'approveAll')
			],
			[
				'primary',
				async (p) =>
					setPrimarySkillAction(
						deps,
						await at(p, '/x', { task: sheetTaskId, skill: skillA }),
						courseId
					)
			],
			['remap', async (p) => remapAction(deps, await at(p, '/x'), courseId)],
			[
				'correct',
				async (p) =>
					correctPageAction(
						deps,
						await at(p, '/x', { page: '1', markdown: 'text' }),
						courseId,
						lectureId
					)
			],
			[
				'retry',
				async (p) =>
					retryJobAction(deps, await at(p, '/x', { jobRunId: crypto.randomUUID() }), courseId)
			]
		];
		for (const [name, call] of calls) {
			// The image has no file in storage; the roles are what is asked here.
			const owned = await outcome(() => call(owner));
			expect(owned, `${name} for the owner`).not.toBe(403);
			expect(await outcome(() => call(editor)), `${name} for an editor`).not.toBe(403);
			expect(await outcome(() => call(learner)), `${name} for a learner`).toBe(403);
			expect(await outcome(() => call(stranger)), `${name} for a stranger`).toBe(404);
			expect(await outcome(() => call(null)), `${name} signed out`).toBe('redirect');
		}
	});

	it('shows nothing of the held-out exam on any screen, for the owner or an editor', async () => {
		for (const person of [owner, editor]) {
			const graph = await loadGraphReview(deps, await at(person, `/x?skill=${skillA}`), courseId);
			const everything = [
				graph,
				await loadMappingReview(deps, await at(person, '/x'), courseId),
				await loadWeights(deps, await at(person, '/x'), courseId),
				await loadProcessing(deps, await at(person, '/x'), courseId),
				await loadParsePreview(deps, await at(person, '/x'), courseId, lectureId)
			];
			expect(JSON.stringify(everything)).not.toContain(secret);
			// The skill that the exam points into still shows its own lecture passage and sheet task.
			expect(graph.detail?.passages.map((p) => p.text)).toEqual([
				'Lecture passage about eigenvalues'
			]);
			expect(graph.detail?.tasks.map((task) => task.text)).toEqual(['Sheet task one']);
			expect(graph.skills.find((s) => s.id === skillA)?.tasks).toBe(1);
			// The weight that the exam gave is a number on the skill, not a task.
			expect(graph.skills.find((s) => s.id === skillA)?.examWeight).toBeCloseTo(0.8);
		}
		for (const person of [owner, editor]) {
			expect(
				await outcome(async () => loadParsePreview(deps, await at(person, '/x'), courseId, mockId))
			).toBe(404);
			expect(
				await outcome(async () =>
					servePageImage(deps, await at(person, '/x'), courseId, mockId, '1')
				)
			).toBe(404);
			expect(
				await outcome(async () =>
					correctPageAction(
						deps,
						await at(person, '/x', { page: '1', markdown: 'changed' }),
						courseId,
						mockId
					)
				)
			).toBe(404);
		}
		const page = (await t.database.db.select().from(schema.sourcePage)).find(
			(row) => row.documentId === mockId
		);
		expect(page?.markdown).toContain(secret);
	});

	it('refuses a name that is taken, an edge that would make a circle, and an approval without a source', async () => {
		const run = async (
			form: Parameters<typeof graphEditAction>[3],
			fields: Record<string, string>
		) =>
			(await graphEditAction(deps, await at(owner, '/x', fields), courseId, form)) as {
				status?: number;
				data?: { problem?: string; cycle?: string[] };
				done?: true;
			};

		expect((await run('rename', { skill: skillA, name: 'Eigenvalues of a matrix' })).done).toBe(
			true
		);
		const clash = await run('rename', { skill: skillB, name: 'eigenvalues of a matrix' });
		expect(clash.status).toBe(409);
		expect(clash.data?.problem).toBe('name_taken');

		expect((await run('addEdge', { skill: skillB, other: skillA, way: 'requires' })).done).toBe(
			true
		);
		const circle = await run('addEdge', { skill: skillA, other: skillB, way: 'requires' });
		expect(circle.status).toBe(409);
		expect(circle.data?.problem).toBe('would_create_cycle');
		expect(circle.data?.cycle).toContain('Eigenspaces');
		const edges = await t.database.db.select().from(schema.skillEdge);
		expect(edges).toHaveLength(1);

		const none = await run('approve', { skill: skillC });
		expect(none.data?.problem).toBe('no_source');
		expect((await run('approve', { skill: skillB })).done).toBe(true);
		// The mapping of tasks to the approved skills is started by the approval.
		expect(queued.map((job) => job.kind)).toContain('ingest.map-tasks');

		expect((await run('rename', { skill: 'not-an-id', name: 'x' })).data?.problem).toBe(
			'invalid_form'
		);
	});

	it('changes the main skill of a task and counts the exam weights again, from the exam too', async () => {
		const result = (await setPrimarySkillAction(
			deps,
			await at(owner, '/x', { task: sheetTaskId, skill: skillB }),
			courseId
		)) as { done?: true };
		// Only an approved skill may be chosen: the first skill is still a draft.
		expect(result.done).toBe(true);
		const rows = await t.database.db.select().from(schema.sourceTaskSkill);
		expect(rows.find((row) => row.sourceTaskId === sheetTaskId)?.skillId).toBe(skillB);
		const skills = await t.database.db.select().from(schema.skill);
		// The held-out exam's only task is still mapped to the first skill, so it keeps all the weight.
		expect(skills.find((s) => s.id === skillA)?.examWeight).toBeCloseTo(1);
		expect(skills.find((s) => s.id === skillB)?.examWeight).toBeCloseTo(0);

		const draft = (await setPrimarySkillAction(
			deps,
			await at(owner, '/x', { task: sheetTaskId, skill: skillC }),
			courseId
		)) as { status?: number };
		expect(draft.status).toBe(409);
	});

	it('keeps what the parser made when a page is corrected, and queues what follows with a hash of the pages', async () => {
		queued.length = 0;
		const done = (await correctPageAction(
			deps,
			await at(owner, '/x', { page: '1', markdown: 'Corrected $\\lambda$' }),
			courseId,
			lectureId
		)) as { done?: true; queued?: boolean };
		expect(done).toMatchObject({ done: true, queued: true });
		const page = (await t.database.db.select().from(schema.sourcePage)).find(
			(row) => row.documentId === lectureId
		);
		expect(page).toMatchObject({
			markdown: 'Corrected $\\lambda$',
			originalMarkdown: 'The lecture explains eigenvalues.',
			corrected: true,
			needsReview: false
		});
		expect(queued).toHaveLength(1);
		expect(queued[0]?.kind).toBe('ingest.segment');
		expect(queued[0]?.input.pagesHash).toMatch(/^[0-9a-f]{64}$/);

		const long = (await correctPageAction(
			deps,
			await at(owner, '/x', { page: '1', markdown: 'x'.repeat(200_001) }),
			courseId,
			lectureId
		)) as { status?: number };
		expect(long.status).toBe(413);
		const preview = await loadParsePreview(deps, await at(owner, '/x'), courseId, lectureId);
		expect(preview.counts).toMatchObject({ pages: 1, needReview: 0, corrected: 1 });
	});

	it('puts a step that gave up back with its own input, and not one that did not', async () => {
		const { run } = await insertJobRun(t.database.db, {
			kind: 'ingest.parse',
			queue: 'ingest',
			courseId,
			userId: owner.id,
			entityType: 'source_document',
			entityId: lectureId,
			inputHash: 'retry-me',
			input: { schema_version: 1, courseId, documentId: lectureId, sha256: 'f'.repeat(64) }
		});
		const open = await retryJobAction(
			deps,
			await at(owner, '/x', { jobRunId: run.id }),
			courseId
		).catch((thrown: unknown) => thrown);
		expect(isHttpError(open) && open.status).toBe(404);

		await markJobRunFailed(t.database.db, run.id, 'the parser said no');
		queued.length = 0;
		const retried = (await retryJobAction(
			deps,
			await at(owner, '/x', { jobRunId: run.id }),
			courseId
		)) as { done?: true };
		expect(retried.done).toBe(true);
		expect(queued[0]).toEqual({
			kind: 'ingest.parse',
			input: { courseId, documentId: lectureId, sha256: 'f'.repeat(64) }
		});
		const view = await loadProcessing(deps, await at(owner, '/x'), courseId);
		expect(view.jobs.find((job) => job.id === run.id)).toMatchObject({
			status: 'failed',
			error: 'the parser said no',
			name: 'lecture.pdf'
		});
	});
});
