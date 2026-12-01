import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from '@teach/config';
import {
	createCourseWithOwner,
	documentDraft,
	insertSourceDocument,
	listSkills,
	misconception,
	nearestChunks,
	pageCounts,
	reviewChunks,
	reviewPages,
	reviewTasks,
	setBudget,
	setModelSlot,
	skill,
	skillEdge,
	sourceChunk,
	sourceDocument,
	sourceTask,
	sourceTaskSkill,
	user,
	type SourceDocument,
	schema
} from '@teach/db';
const { jobRun } = schema;
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import {
	applyGraphEdit,
	addEdge,
	approveAll,
	createPdfiumReader,
	enqueueMapping,
	enqueueParse,
	evaluateGraph,
	evaluateMapping,
	evaluateParse,
	findCycle,
	loadGraph,
	renameSkill,
	reviewReport,
	type Enqueue
} from '@teach/ingest';
import {
	fixtureFiles,
	referenceGraph,
	referencePages,
	referenceTaskSkills,
	skillNames,
	stubModelAdapter,
	type FixtureFile,
	type SkillKey
} from '@teach/ingest/testing';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { createDbRequestStore, createDbStore, createGateway } from '@teach/llm';
import { stubBatchApi } from '@teach/llm/testing';
import { createFilesystemDriver, sourceKey } from '@teach/storage';
import { and, asc, eq, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createCourseProcessedHandler } from './handlers/course-mail';
import { createIngestHandlers, type IngestRuntime } from './handlers/ingest';
import { selftestHandler } from './handlers/selftest';
import { startWorker, type RunningWorker } from './runtime';
import { deleteKeys, testPrefix, testRedisUrl, waitFor } from './testing/support';

// M4 integration test. The whole pipeline runs on the fixture course through the worker, in a
// real PostgreSQL and a real Redis, with the stub model behind the real gateway: upload ->
// parse (PDFium of services/parser, vision slot for formula pages) -> segment with embeddings
// in pgvector -> task extraction and pairing -> graph drafting -> review through the pure edit
// functions -> approval -> mapping of tasks and exam weights. Then one document is added, and
// nothing that succeeded runs again. Needs the Compose stack and uv. Redis database 10.

const redisUrl = testRedisUrl();
const keys = { mistral: 'stub-key-0123456789' };
const secretOfTheExam = 'Compute all eigenvalues of';

let database: TestDatabase;
let redis: Redis;
let subscriber: Redis;
let storageDirectory: string;
let system: JobSystem;
let worker: RunningWorker;
let prefix: string;
const calls = new Map<string, number>();
let batches: ReturnType<typeof stubBatchApi>;
const heard: { channel: string; type: string; kind: string; done: number | null }[] = [];

let ownerId: string;
let courseId: string;
const documents = new Map<string, SourceDocument>();

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const enqueue: Enqueue = (kind, input, target) => system.enqueue(kind, input, target);

async function upload(file: FixtureFile): Promise<SourceDocument> {
	const hash = sha(file.bytes);
	const extension = file.filename.split('.').pop()!;
	const key = sourceKey(courseId, hash, extension);
	await createFilesystemDriver(storageDirectory).put(key, file.bytes);
	const { document } = await insertSourceDocument(database.db, {
		courseId,
		kind: file.kind,
		examRole: file.examRole,
		filename: file.filename,
		mime: file.mime,
		bytes: file.bytes.length,
		sha256: hash,
		storageKey: key,
		uploadedBy: ownerId
	});
	documents.set(file.filename, document);
	await enqueueParse(enqueue, document, ownerId);
	return document;
}

/** Waits until no job is queued or running and at least `min` have succeeded. */
async function settled(min: number, timeoutMs = 90_000): Promise<void> {
	await waitFor(
		async () => {
			const rows = await database.db.select({ status: jobRun.status }).from(jobRun);
			const open = rows.filter((r) => r.status === 'queued' || r.status === 'running').length;
			const done = rows.filter((r) => r.status === 'succeeded').length;
			return open === 0 && done >= min ? true : undefined;
		},
		'the pipeline to settle',
		timeoutMs
	);
}

const runs = async () =>
	(await database.db.select().from(jobRun).orderBy(asc(jobRun.createdAt))).map((run) => ({
		id: run.id,
		kind: run.kind,
		entityId: run.entityId,
		status: run.status,
		attempts: run.attemptCount,
		finishedAt: run.finishedAt?.toISOString() ?? null
	}));

beforeAll(async () => {
	const env = parseEnv(process.env, ['REDIS_URL']);
	void env;
	database = await createTestDatabase();
	redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
	subscriber = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
	prefix = testPrefix();
	storageDirectory = await mkdtemp(join(tmpdir(), 'teach-ingest-'));

	for (const [role, model] of [
		['author', 'stub-author'],
		['vision', 'stub-vision'],
		['embed', 'stub-embed']
	] as const)
		await setModelSlot(database.db, {
			role,
			provider: 'mistral',
			model,
			// A price of one dollar per million tokens, so that a call of 150 tokens costs 150 micro-dollars.
			params: { schema_version: 1, price: { inputPerMTok: 1, outputPerMTok: 1 } }
		});

	const [owner] = await database.db
		.insert(user)
		.values({ name: 'Owner', email: 'ingest-owner@example.org' })
		.returning();
	ownerId = owner!.id;
	courseId = (await createCourseWithOwner(database.db, { ownerId, title: 'Linear algebra' })).id;

	system = createJobSystem({
		db: database.db,
		redisUrl,
		definitions: jobDefinitions,
		prefix
	});
	// The background gateway of the worker in batch mode: every structured call of the pipeline
	// goes through a stub batch endpoint, which answers on its second poll.
	const adapter = stubModelAdapter({ calls, proposeCycle: true });
	const batchAdapter = Object.assign(adapter, { batch: stubBatchApi(adapter, { polls: 2 }) });
	const gateway = createGateway({
		store: createDbStore({ db: database.db, keys }),
		adapterFor: () => batchAdapter,
		background: {
			mode: 'batch',
			requests: createDbRequestStore(database.db),
			transport: { windowMs: 50, pollMs: { first: 20, max: 100 } }
		}
	});
	batches = batchAdapter.batch;
	const pdfReader = await createPdfiumReader();
	const runtime: IngestRuntime = {
		storage: createFilesystemDriver(storageDirectory),
		pdfReader: () => Promise.resolve(pdfReader),
		forDb: () => ({ gateway, enqueue })
	};
	worker = startWorker({
		db: database.db,
		redisUrl,
		definitions: jobDefinitions,
		handlers: {
			'system.selftest': selftestHandler,
			...createIngestHandlers(runtime),
			// The factory has a test of its own; here it only has to be queued after the mapping.
			'factory.course': (context) => context.commit().then(() => undefined),
			'factory.units': (context) => context.commit().then(() => undefined),
			// The mail that tells the owner is sent to nobody here: the review test reads it in Mailpit.
			'mail.course-processed': createCourseProcessedHandler({
				mailer: () => ({
					send: () => Promise.resolve(),
					verify: () => Promise.resolve(),
					close: () => {}
				}),
				origin: () => 'http://localhost'
			})
		},
		prefix,
		concurrency: 4
	});
	await worker.ready;

	subscriber.on('message', (channel: string, message: string) => {
		const event = JSON.parse(message) as {
			type: string;
			data: { kind: string; done: number | null };
		};
		heard.push({ channel, type: event.type, kind: event.data.kind, done: event.data.done });
	});
	await subscriber.subscribe(`evt:user:${ownerId}`, `evt:course:${courseId}`);
}, 90_000);

afterAll(async () => {
	await worker?.close();
	await system?.close();
	if (redis) {
		await deleteKeys(redis, `${prefix}:*`, `evt:*:user:${ownerId}`, `evt:*:course:${courseId}`);
		redis.disconnect();
	}
	subscriber?.disconnect();
	await database?.drop();
	await rm(storageDirectory, { recursive: true, force: true });
});

describe('the whole pipeline on the fixture course', () => {
	it('goes from the upload to a drafted graph without anyone touching the database', async () => {
		for (const file of fixtureFiles()) await upload(file);
		// 4 parses, 4 segmentations, 3 extractions (sheet, solutions, exam) and the draft(s).
		await settled(12);

		const all = await runs();
		expect(all.filter((r) => r.status === 'failed')).toEqual([]);
		const count = (kind: string) =>
			all.filter((r) => r.kind === kind && r.status === 'succeeded').length;
		expect([count('ingest.parse'), count('ingest.segment'), count('ingest.extract-tasks')]).toEqual(
			[4, 4, 3]
		);
		expect(count('ingest.draft-graph')).toBeGreaterThanOrEqual(1);
		// A job that ran once ran once: no retries in a clean run.
		// The mail waits for the steps by trying again; the steps themselves do not. A draft that
		// finds the draft of the course still waiting on its batch tries again later (DraftBusy).
		expect(
			all
				.filter((r) => r.kind.startsWith('ingest.') && r.kind !== 'ingest.draft-graph')
				.every((r) => r.attempts === 1)
		).toBe(true);

		const docs = await database.db.select().from(sourceDocument);
		expect(docs.every((d) => d.parseStatus === 'parsed')).toBe(true);
		const lecture = documents.get('lecture.pdf')!;
		const [parsedLecture] = await database.db
			.select()
			.from(sourceDocument)
			.where(eq(sourceDocument.id, lecture.id));
		expect(parsedLecture).toMatchObject({ pageCount: 3, parser: 'pdfium' });
		expect(parsedLecture!.parserVersion).toMatch(/^pypdfium2-/);
	});

	it('parses the formula pages of the PDF with the vision model and keeps the page images', async () => {
		const lecture = documents.get('lecture.pdf')!;
		const pages = await reviewPages(database.db, courseId, 'owner', lecture.id);
		expect(pages.map((p) => [p.number, p.method])).toEqual([
			[1, 'vision'],
			[2, 'vision'],
			[3, 'vision']
		]);
		expect(pages.every((p) => p.imageKey?.endsWith(`/pages/${p.number}.png`))).toBe(true);
		const evaluation = evaluateParse(
			pages.map((p) => p.markdown),
			referencePages()
		);
		// Against the stub, which returns the reference: the measure and the plumbing, not a model.
		expect(evaluation).toMatchObject({ pages: 3, needingCorrection: 0, share: 0 });
		expect(await pageCounts(database.db, lecture.id)).toEqual({
			pages: 3,
			needingReview: 0,
			corrected: 0
		});
		expect(calls.get('ingest_transcribe-page') ?? calls.get('ingest_transcribe_page')).toBe(3);
	});

	it('segments into typed chunks with an embedding in pgvector each', async () => {
		const chunks = await database.db.select().from(sourceChunk);
		expect(chunks.length).toBeGreaterThan(10);
		const withVectors = await database.db.execute<{ n: number }>(
			sql`select count(*)::int as n from source_chunk where embedding is not null`
		);
		expect(withVectors.rows[0]!.n).toBe(chunks.length);
		const lecture = documents.get('lecture.pdf')!;
		const kinds = chunks.filter((c) => c.documentId === lecture.id).map((c) => c.kind);
		expect([
			kinds.filter((k) => k === 'definition').length,
			kinds.filter((k) => k === 'theorem').length,
			kinds.filter((k) => k === 'example').length
		]).toEqual([4, 4, 3]);
	});

	it('extracts the tasks, pairs the solutions and leaves the exam without any', async () => {
		const rows = await database.db.select().from(sourceTask).orderBy(asc(sourceTask.ordinal));
		const sheet = documents.get('sheet.md')!;
		const exam = documents.get('exam-mock.md')!;
		const sheetTasks = rows.filter((t) => t.documentId === sheet.id && t.role === 'task');
		expect(sheetTasks.map((t) => t.label)).toEqual(['1', '2', 'a', 'b', '3', '4']);
		expect(sheetTasks.filter((t) => t.solutionMd !== null)).toHaveLength(5);
		expect(sheetTasks.find((t) => t.label === '2')!.solutionMd).toBeNull();
		expect(sheetTasks.find((t) => t.label === 'b')).toMatchObject({ points: 4, paired: 'label' });
		const examTasks = rows.filter((t) => t.documentId === exam.id && t.role === 'task');
		expect(examTasks).toHaveLength(3);
		expect(examTasks.every((t) => t.solutionMd === null)).toBe(true);
	});

	it('drafts a graph that passes the structural checks and refuses the circle the model proposed', async () => {
		const graph = await loadGraph(database.db, courseId);
		const reference = referenceGraph();
		expect(graph.skills.map((s) => s.name).sort()).toEqual(
			Object.values(skillNames)
				.map((names) => names[0]!)
				.sort()
		);
		expect(graph.skills.every((s) => s.status === 'draft' && s.chunkIds.length > 0)).toBe(true);
		expect(findCycle(graph)).toBeUndefined();
		const requires = graph.edges.filter((e) => e.type === 'requires');
		expect(requires).toHaveLength(5);
		expect(graph.edges.filter((e) => e.type === 'confusable')).toHaveLength(1);
		const evaluation = evaluateGraph({ skills: graph.skills, edges: graph.edges }, reference);
		expect(evaluation).toMatchObject({ found: 6, invented: 0, edgePrecision: 1, recall: 1 });
		expect((await database.db.select().from(misconception)).length).toBe(2);
		const report = await reviewReport(database.db, courseId);
		expect(report.findings.filter((f) => f.severity === 'error')).toEqual([]);

		const [course] = await database.db
			.execute<{ status: string }>(sql`select status from course where id = ${courseId}`)
			.then((r) => r.rows);
		expect(course!.status).toBe('review');
	});

	// Exit criterion: mock-exam content appears in no review screen and no response to any role.
	it('shows the held-out exam to no role, and no skill points into it', async () => {
		const exam = documents.get('exam-mock.md')!;
		const [editor, learner] = await database.db
			.insert(user)
			.values([
				{ name: 'Editor', email: 'ingest-editor@example.org' },
				{ name: 'Learner', email: 'ingest-learner@example.org' }
			])
			.returning();
		void editor;
		void learner;
		const seen = async (role: 'owner' | 'editor' | 'learner') =>
			JSON.stringify([
				await Promise.all(
					[...documents.values()].map((d) => reviewPages(database.db, courseId, role, d.id))
				),
				await reviewChunks(database.db, courseId, role),
				await reviewChunks(database.db, courseId, role, exam.id),
				await reviewTasks(database.db, courseId, role),
				await nearestChunks(database.db, courseId, role, new Array<number>(1024).fill(0.01), 50)
			]);
		for (const role of ['owner', 'editor', 'learner'] as const)
			expect(await seen(role), role).not.toContain(secretOfTheExam);
		expect(await seen('owner')).toContain('Eigenvalues of small matrices');
		const mockChunks = await database.db
			.select({ id: sourceChunk.id })
			.from(sourceChunk)
			.where(eq(sourceChunk.documentId, exam.id));
		expect(mockChunks.length).toBeGreaterThan(0);
		const skills = await database.db.select().from(skill);
		const pointedTo = new Set(skills.flatMap((s) => s.origin.chunk_ids));
		expect(mockChunks.some((c) => pointedTo.has(c.id))).toBe(false);
		// The exam is not drafted from, and has no draft record.
		const drafted = await database.db.select().from(documentDraft);
		expect(drafted.map((d) => d.documentId)).not.toContain(exam.id);
	});

	it('is reviewed through the pure edit functions, and a circle is refused', async () => {
		const graph = await loadGraph(database.db, courseId);
		const named = (key: SkillKey) => graph.skills.find((s) => s.name === skillNames[key][0])!;
		const renamed = await applyGraphEdit(database.db, courseId, (g) =>
			renameSkill(g, named('charpoly').id, 'The characteristic polynomial')
		);
		expect(renamed.ok).toBe(true);
		const circle = await applyGraphEdit(database.db, courseId, (g) =>
			addEdge(g, {
				from: named('matrix-power').id,
				to: named('charpoly').id,
				type: 'requires'
			})
		);
		expect(circle).toMatchObject({ ok: false, error: { code: 'would_create_cycle' } });
		const approved = await applyGraphEdit(database.db, courseId, approveAll);
		expect(approved.ok).toBe(true);
		const final = await loadGraph(database.db, courseId);
		expect(final.skills.every((s) => s.status === 'approved')).toBe(true);
		expect(final.skills.find((s) => s.id === named('charpoly').id)!.name).toBe(
			'The characteristic polynomial'
		);
		const edges = await database.db
			.select()
			.from(skillEdge)
			.where(eq(skillEdge.courseId, courseId));
		expect(edges.every((e) => e.status === 'approved')).toBe(true);
	});

	it('maps every task, the exam included, and weights the skills by the exam points', async () => {
		const outcome = await enqueueMapping(database.db, enqueue, courseId, ownerId);
		expect(outcome === 'queued' || outcome === 'pending' || outcome === 'done').toBe(true);
		await waitFor(
			async () =>
				(await runs()).some((r) => r.kind === 'ingest.map-tasks' && r.status === 'succeeded') ||
				undefined,
			'the mapping',
			30_000
		);
		await settled(13);
		const skills = await listSkills(database.db, courseId);
		// The mapping hands the approved skills to the factory (stage 7).
		expect((await runs()).some((r) => r.kind === 'factory.course' && r.entityId === courseId)).toBe(
			true
		);

		const tasks = await database.db.select().from(sourceTask).where(eq(sourceTask.role, 'task'));
		const mappings = await database.db.select().from(sourceTaskSkill);
		const parents = new Set(tasks.map((t) => t.parentId).filter(Boolean));
		const leaves = tasks.filter((t) => !parents.has(t.id));
		expect(leaves).toHaveLength(8);
		for (const leaf of leaves)
			expect(
				mappings.filter((m) => m.sourceTaskId === leaf.id && m.role === 'primary')
			).toHaveLength(1);

		// Agreement with the hand labels of the fixture course.
		const labels = referenceTaskSkills();
		const skillByKey = new Map<string, string>();
		const referenceNames = new Map(referenceGraph().skills.map((s) => [s.key, s.name]));
		for (const [key, name] of referenceNames) {
			const found = skills.find((s) => s.name === name);
			if (found) skillByKey.set(key, found.id);
		}
		// `charpoly` was renamed in the review above.
		skillByKey.set('charpoly', skills.find((s) => s.name === 'The characteristic polynomial')!.id);
		const handLabels = new Map<string, string>();
		const draft = new Map<string, string>();
		for (const leaf of leaves) {
			const document = [...documents.values()].find((d) => d.id === leaf.documentId)!;
			const parent = tasks.find((t) => t.id === leaf.parentId);
			const label = `${parent?.label ?? ''}${leaf.label}`;
			const expected = labels[document.filename]?.[label];
			if (expected === undefined) continue;
			handLabels.set(leaf.id, skillByKey.get(expected)!);
			draft.set(
				leaf.id,
				mappings.find((m) => m.sourceTaskId === leaf.id && m.role === 'primary')!.skillId
			);
		}
		expect(evaluateMapping(draft, handLabels)).toMatchObject({ tasks: 8, agreement: 1 });

		// 6 + 4 + 5 points of the mock exam; nothing else is an exam.
		const weight = (key: string) => skills.find((s) => s.id === skillByKey.get(key))!.examWeight;
		expect(weight('compute-eigenvalues')).toBeCloseTo(6 / 15);
		expect(weight('diagonalisable')).toBeCloseTo(4 / 15);
		expect(weight('matrix-power')).toBeCloseTo(5 / 15);
		expect(weight('eigenspace')).toBe(0);
		expect(skills.reduce((sum, s) => sum + s.examWeight, 0)).toBeCloseTo(1);
	});

	it('tells the person of the progress over the event channels, never with the input', () => {
		const kinds = new Set(heard.map((e) => e.kind));
		expect(kinds).toEqual(
			new Set([
				'ingest.parse',
				'ingest.segment',
				'ingest.extract-tasks',
				'ingest.draft-graph',
				'ingest.map-tasks',
				'mail.course-processed',
				'factory.course',
				'factory.units'
			])
		);
		expect(
			heard.some((e) => e.type === 'job.progress' && e.kind === 'ingest.parse' && e.done === 3)
		).toBe(true);
		expect(heard.some((e) => e.type === 'job.succeeded')).toBe(true);
		expect(JSON.stringify(heard)).not.toContain('sha256');
	});

	it('writes every model call to the log with the job and the course it was for', async () => {
		const rows = await database.db.execute<{
			prompt_id: string;
			n: number;
			without_job: number;
			without_course: number;
		}>(sql`select prompt_id, count(*)::int as n,
			count(*) filter (where job_run_id is null)::int as without_job,
			count(*) filter (where course_id is null)::int as without_course
			from llm_call group by prompt_id order by prompt_id`);
		const byPrompt = Object.fromEntries(rows.rows.map((r) => [r.prompt_id, r]));
		expect(Object.keys(byPrompt)).toEqual(
			expect.arrayContaining([
				'ingest.embed',
				'ingest.extract-tasks',
				'ingest.map-tasks',
				'ingest.skill-candidates',
				'ingest.skill-consolidate',
				'ingest.skill-edges',
				'ingest.skill-misconceptions',
				'ingest.transcribe-page'
			])
		);
		expect(rows.rows.every((r) => r.without_job === 0 && r.without_course === 0)).toBe(true);
	});

	it('sends the structured calls through batches at half the price, pages of a document together', async () => {
		const rows = await database.db.execute<{ prompt_id: string; batch: boolean; cost: number }>(
			sql`select prompt_id, batch, cost_micro_usd::int as cost from llm_call
				where prompt_id <> 'ingest.embed' and status = 'ok' and cost_micro_usd > 0`
		);
		expect(rows.rows.length).toBeGreaterThan(0);
		// 150 tokens at a dollar per million: 150 micro-dollars live, 75 in a batch.
		expect(rows.rows.every((r) => r.batch && r.cost === 75)).toBe(true);
		expect(batches.submitted.some((batch) => batch.customIds.length > 1)).toBe(true);
		const pending = await database.db.execute<{ n: number }>(
			sql`select count(*)::int as n from llm_request where status <> 'done'`
		);
		expect(pending.rows[0]!.n).toBe(0);
	});
});

describe('adding one document', () => {
	// Exit criterion: adding one document and rerunning repeats no job that already succeeded.
	it('runs the new document through the stages and repeats nothing that succeeded', async () => {
		const before = await runs();
		const callsBefore = await database.db.execute<{ job_run_id: string; n: number }>(
			sql`select job_run_id, count(*)::int as n from llm_call group by job_run_id`
		);
		const draftedBefore = await database.db.select().from(documentDraft);
		const skillsBefore = await listSkills(database.db, courseId);

		const second = new TextEncoder().encode(
			[
				'# Exercise sheet 2: powers',
				'',
				'## Task 1 (5 points)',
				'',
				'Let $A = P D P^{-1}$ with $D = \\operatorname{diag}(1, 4)$. Compute $A^{3}$ in terms of $P$.'
			].join('\n')
		);
		const document = await upload({
			filename: 'sheet2.md',
			mime: 'text/markdown',
			kind: 'sheet',
			examRole: null,
			bytes: second
		});
		await settled(before.filter((r) => r.status === 'succeeded').length + 3);

		const after = await runs();
		// Every job that had succeeded is the same row, untouched.
		for (const old of before.filter((r) => r.status === 'succeeded'))
			expect(after.find((r) => r.id === old.id)).toEqual(old);
		// The new document ran parse, segment and extraction, once each.
		const forNew = after.filter((r) => r.entityId === document.id);
		expect(forNew.map((r) => r.kind).sort()).toEqual([
			'ingest.extract-tasks',
			'ingest.parse',
			'ingest.segment'
		]);
		expect(forNew.every((r) => r.status === 'succeeded' && r.attempts === 1)).toBe(true);

		// No model call was made again for the work of an earlier job.
		const callsAfter = await database.db.execute<{ job_run_id: string; n: number }>(
			sql`select job_run_id, count(*)::int as n from llm_call group by job_run_id`
		);
		const was = new Map(callsBefore.rows.map((r) => [r.job_run_id, r.n]));
		for (const row of callsAfter.rows)
			if (was.has(row.job_run_id)) expect(row.n).toBe(was.get(row.job_run_id));

		// Putting the earlier jobs in the queue again changes nothing.
		for (const file of fixtureFiles()) {
			const old = documents.get(file.filename)!;
			expect((await enqueueParse(enqueue, old, ownerId)).outcome).toBe('done');
		}
		expect((await runs()).length).toBe(after.length);

		// The draft looked at the new document only; approved skills are as they were.
		const drafted = await database.db.select().from(documentDraft);
		for (const old of draftedBefore)
			expect(drafted.find((d) => d.documentId === old.documentId)!.draftedAt).toEqual(
				old.draftedAt
			);
		expect(drafted).toHaveLength(draftedBefore.length + 1);
		const skillsAfter = await listSkills(database.db, courseId);
		for (const old of skillsBefore) {
			const same = skillsAfter.find((s) => s.id === old.id)!;
			expect([same.name, same.status, same.slug]).toEqual([old.name, old.status, old.slug]);
		}
		expect(skillsAfter).toHaveLength(skillsBefore.length);
		const graph = await loadGraph(database.db, courseId);
		expect(findCycle(graph)).toBeUndefined();
	}, 120_000);
});

describe('a budget that is reached', () => {
	it('stops the pipeline with the file marked failed and goes on when the budget is raised', async () => {
		const [owner] = await database.db
			.insert(user)
			.values({ name: 'Second', email: 'ingest-second@example.org' })
			.returning();
		const course = await createCourseWithOwner(database.db, {
			ownerId: owner!.id,
			title: 'Budget'
		});
		// 150 micro-dollars a call: the third page of the lecture meets the limit.
		await setBudget(database.db, 'course', course.id, 200);
		const lecture = fixtureFiles().find((f) => f.filename === 'lecture.pdf')!;
		const hash = sha(lecture.bytes);
		const key = sourceKey(course.id, hash, 'pdf');
		await createFilesystemDriver(storageDirectory).put(key, lecture.bytes);
		const { document } = await insertSourceDocument(database.db, {
			courseId: course.id,
			kind: 'lecture',
			filename: 'lecture.pdf',
			mime: 'application/pdf',
			bytes: lecture.bytes.length,
			sha256: hash,
			storageKey: key,
			uploadedBy: owner!.id
		});
		await enqueueParse(enqueue, document, owner!.id);
		const failed = await waitFor(
			async () =>
				(
					await database.db
						.select()
						.from(jobRun)
						.where(and(eq(jobRun.entityId, document.id), eq(jobRun.status, 'failed')))
				)[0],
			'the parse to stop at the budget',
			30_000
		);
		expect(failed.error).toMatch(/budget/);
		const [stopped] = await database.db
			.select()
			.from(sourceDocument)
			.where(eq(sourceDocument.id, document.id));
		expect(stopped!.parseStatus).toBe('failed');

		await setBudget(database.db, 'course', course.id, 100_000_000);
		expect((await enqueueParse(enqueue, document, owner!.id)).outcome).toBe('queued');
		await waitFor(
			async () => {
				const [row] = await database.db
					.select()
					.from(sourceDocument)
					.where(eq(sourceDocument.id, document.id));
				return row!.parseStatus === 'parsed' || undefined;
			},
			'the parse to resume',
			30_000
		);
	}, 90_000);
});
