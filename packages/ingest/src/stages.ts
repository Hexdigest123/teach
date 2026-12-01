import { createHash } from 'node:crypto';
import {
	chunksForDrafting,
	chunksWithoutEmbedding,
	documentDraft,
	draftableDocumentIds,
	findCourse,
	findSourceDocument,
	holdsLease,
	listSkills,
	markParseFailed,
	markParsed,
	markParsing,
	pagesForPipeline,
	primaryTaskCounts,
	releaseLease,
	renewLease,
	rowsForPairing,
	saveChunks,
	saveMappingAndWeights,
	savePages,
	savePairing,
	saveTasks,
	setChunkEmbeddings,
	setCourseStatus,
	takeLease,
	tasksForMapping,
	type Db,
	type Executor,
	type NewTask,
	type Tx
} from '@teach/db';
import { ingestSkillCandidates } from '@teach/prompts';
import { eq, sql } from 'drizzle-orm';
import { gatewayEmbedder, type Embedder } from './embed';
import { addEdge } from './graph/ops';
import { draftGraph, type DraftResult } from './graph/draft';
import {
	idSource,
	loadGraph,
	lockGraph,
	newUuids,
	saveGraph,
	saveMisconceptions
} from './graph/store';
import type { Graph } from './graph/types';
import { checkGraph, skillRangeFor, type CheckReport } from './graph/checks';
import type { ModelGateway } from './model';
import { formatOf, parseFile } from './parse';
import { visionTranscriber } from './parse/vision';
import type { PdfReader } from './parse/types';
import { segmentPages } from './segment/segment';
import { extractTaskItems, pairCourse } from './tasks/extract';
import { mapTasksToSkills } from './tasks/map';
import { computeExamWeights, taskShares } from './tasks/weights';

/**
 * The stages of the pipeline as plain functions over a context, so that the worker's handlers
 * are a few lines each and the whole pipeline can be run in a test with a stub provider. Every
 * stage may run twice: what it writes before `commit` is safe to repeat, what has to happen
 * exactly once is in the effect of `commit`, and the jobs it queues next are keyed by their
 * input, so queuing them again repeats nothing.
 */

/** The part of a file store the pipeline needs. `StorageDriver` of `@teach/storage` has it. */
export interface FileStore {
	read(key: string): Promise<Uint8Array>;
	put(key: string, data: Uint8Array): Promise<void>;
}

export type EnqueueOutcome = 'queued' | 'pending' | 'done';
export type Enqueue = (
	kind: string,
	input: unknown,
	target: { entityId: string; courseId: string; userId: string | null }
) => Promise<{ outcome: EnqueueOutcome }>;

export interface StageContext {
	db: Db;
	courseId: string;
	userId: string | null;
	jobRunId: string;
	gateway: ModelGateway;
	storage: FileStore;
	pdfReader: () => Promise<PdfReader>;
	enqueue: Enqueue;
	progress(done: number, total: number): Promise<void>;
	commit(effect?: (tx: Tx) => Promise<void>): Promise<boolean>;
	/** Makes ids of the same kind as every row. */
	newIds?: (db: Db, count: number) => Promise<string[]>;
}

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');

function modelContext(ctx: StageContext, entityKind: string, entityId: string) {
	return {
		userId: ctx.userId,
		courseId: ctx.courseId,
		jobRunId: ctx.jobRunId,
		entityKind,
		entityId
	};
}

function embedderOf(ctx: StageContext): Embedder {
	return gatewayEmbedder(ctx.gateway, {
		userId: ctx.userId,
		courseId: ctx.courseId,
		jobRunId: ctx.jobRunId
	});
}

// ------------------------------------------------------------------ hashes and queuing

/** A hash of the text of every chunk the graph can be drafted from. */
export async function courseChunkSetHash(db: Executor, courseId: string): Promise<string> {
	const chunks = await chunksForDrafting(db, courseId);
	return sha(
		chunks.map((chunk) => `${chunk.documentId}:${chunk.ordinal}:${chunk.contentHash}`).join('\n')
	);
}

export interface MappingInput {
	courseId: string;
	skillSetHash: string;
	taskSetHash: string;
}

/** The input of the mapping job for what the course holds now, or undefined when nothing can be mapped. */
export async function mappingInput(db: Db, courseId: string): Promise<MappingInput | undefined> {
	const skills = (await listSkills(db, courseId, { status: 'approved' })).sort((a, b) =>
		a.id.localeCompare(b.id)
	);
	const tasks = await tasksForMapping(db, courseId);
	if (skills.length === 0 || tasks.length === 0) return undefined;
	return {
		courseId,
		skillSetHash: sha(skills.map((s) => `${s.id}:${s.name}:${s.descriptionMd}`).join('\n')),
		taskSetHash: sha(
			[...tasks]
				.sort((a, b) => a.id.localeCompare(b.id))
				.map((t) => `${t.id}:${t.promptMd}:${t.points ?? ''}`)
				.join('\n')
		)
	};
}

/**
 * Queues the mapping of tasks to the approved skills. The review screen calls it after the
 * graph was approved; extraction calls it when a document is added to an approved course.
 */
export async function enqueueMapping(
	db: Db,
	enqueue: Enqueue,
	courseId: string,
	userId: string | null
): Promise<EnqueueOutcome | undefined> {
	const input = await mappingInput(db, courseId);
	if (input === undefined) return undefined;
	const result = await enqueue('ingest.map-tasks', input, { entityId: courseId, courseId, userId });
	return result.outcome;
}

// ------------------------------------------------------------------ parse

export interface DocumentInput {
	documentId: string;
	sha256: string;
	/** Set when a person corrected a page: it makes the steps after the parse run again. */
	pagesHash?: string | undefined;
}

export async function runParse(ctx: StageContext, input: DocumentInput): Promise<void> {
	const { db, courseId } = ctx;
	const document = await findSourceDocument(db, courseId, input.documentId);
	if (document === undefined) {
		// The file was removed while it waited.
		await ctx.commit();
		return;
	}
	const course = await findCourse(db, courseId);
	if (course !== undefined && course.status === 'draft')
		await setCourseStatus(db, courseId, 'processing');
	await markParsing(db, document.id);
	try {
		const bytes = await ctx.storage.read(document.storageKey);
		const format = formatOf(document.mime, document.filename);
		const context = modelContext(ctx, 'source_document', document.id);
		const base = `courses/${courseId}/sources/${document.sha256}`;
		const parsed = await parseFile(
			{ mime: document.mime, filename: document.filename, bytes },
			{
				reader:
					format === 'pdf'
						? await ctx.pdfReader()
						: { name: 'none', version: '0', read: () => Promise.resolve([]) },
				transcriber: visionTranscriber(ctx.gateway, context),
				language: course?.locale ?? 'de',
				storeImage: async (number, png) => {
					const key = `${base}/pages/${number}.png`;
					await ctx.storage.put(key, png);
					return key;
				},
				onPage: (done, total) => ctx.progress(done, total + 1)
			}
		);
		await savePages(
			db,
			document,
			parsed.pages.map((page) => ({
				number: page.number,
				markdown: page.markdown,
				textLayer: page.textLayer,
				confidence: page.confidence,
				method: page.method,
				needsReview: page.needsReview,
				imageKey: page.imageKey
			}))
		);
		await ctx.storage.put(
			`${base}/parsed.md`,
			new TextEncoder().encode(parsed.pages.map((page) => page.markdown).join('\n\n'))
		);
		await ctx.enqueue(
			'ingest.segment',
			{ courseId, ...input },
			{
				entityId: document.id,
				courseId,
				userId: ctx.userId
			}
		);
		await ctx.commit((tx) =>
			markParsed(tx, document.id, {
				pageCount: parsed.pages.length,
				parser: parsed.parser,
				parserVersion: parsed.parserVersion
			})
		);
	} catch (error) {
		await markParseFailed(db, document.id);
		throw error;
	}
}

// ------------------------------------------------------------------ segment

export async function runSegment(ctx: StageContext, input: DocumentInput): Promise<void> {
	const { db, courseId } = ctx;
	const document = await findSourceDocument(db, courseId, input.documentId);
	if (document === undefined) {
		await ctx.commit();
		return;
	}
	const pages = await pagesForPipeline(db, document.id);
	const chunks = segmentPages(
		pages.map((page) => ({ number: page.number, markdown: page.markdown }))
	);
	await saveChunks(
		db,
		document,
		chunks.map((chunk) => ({ ...chunk, embedding: null }))
	);
	const open = await chunksWithoutEmbedding(db, document.id);
	const embed = gatewayEmbedder(ctx.gateway, modelContext(ctx, 'source_document', document.id));
	const batch = 32;
	for (let start = 0; start < open.length; start += batch) {
		const part = open.slice(start, start + batch);
		const vectors = await embed(part.map((chunk) => chunk.contentMd));
		await setChunkEmbeddings(
			db,
			part.map((chunk, i) => ({ id: chunk.id, embedding: vectors[i]! }))
		);
		await ctx.progress(Math.min(start + batch, open.length), open.length);
	}
	const target = { entityId: document.id, courseId, userId: ctx.userId };
	if (['sheet', 'solution', 'exam'].includes(document.kind))
		await ctx.enqueue('ingest.extract-tasks', { courseId, ...input }, target);
	if ((await draftableDocumentIds(db, courseId)).includes(document.id))
		await ctx.enqueue(
			'ingest.draft-graph',
			{ courseId, chunkSetHash: await courseChunkSetHash(db, courseId) },
			{ entityId: courseId, courseId, userId: ctx.userId }
		);
	await ctx.commit();
}

// ------------------------------------------------------------------ extract tasks

export async function runExtractTasks(ctx: StageContext, input: DocumentInput): Promise<void> {
	const { db, courseId } = ctx;
	const document = await findSourceDocument(db, courseId, input.documentId);
	if (document === undefined) {
		await ctx.commit();
		return;
	}
	const pages = await pagesForPipeline(db, document.id);
	const items = await extractTaskItems(
		ctx.gateway,
		pages.map((page) => ({ number: page.number, markdown: page.markdown })),
		modelContext(ctx, 'source_document', document.id)
	);
	await ctx.progress(1, 3);

	const rows: NewTask[] = [];
	const ordinalOfTask = new Map<string, number>();
	items.forEach((item, index) => {
		const ordinal = index + 1;
		if (item.role === 'task' && item.parentLabel === null) ordinalOfTask.set(item.label, ordinal);
		const parent =
			item.role === 'task' && item.parentLabel !== null
				? (ordinalOfTask.get(item.parentLabel) ?? null)
				: null;
		rows.push({
			ordinal,
			role: item.role,
			parentOrdinal: parent,
			// A sub-solution has no parent row; its label carries the parent's, as `2a`.
			label:
				item.role === 'solution' && item.parentLabel
					? `${item.parentLabel}${item.label}`
					: item.label,
			promptMd: item.textMd,
			solutionMd: null,
			points: item.points,
			pageFrom: item.pageFrom,
			pageTo: item.pageTo,
			paired: null
		});
	});
	await saveTasks(db, document, rows);
	await ctx.progress(2, 3);

	// Every document that adds tasks or solutions can change who is paired with whom.
	const pairs = await pairCourse(await rowsForPairing(db, courseId), embedderOf(ctx));
	await savePairing(db, pairs);
	await ctx.progress(3, 3);

	const mapping = await mappingInput(db, courseId);
	if (mapping !== undefined)
		await ctx.enqueue('ingest.map-tasks', mapping, {
			entityId: courseId,
			courseId,
			userId: ctx.userId
		});
	await ctx.commit();
}

// ------------------------------------------------------------------ draft the graph

/** Puts what a draft added into the graph as it is now, which a person may have edited meanwhile. */
export function mergeDraft(current: Graph, before: Graph, draft: DraftResult): Graph {
	const present = new Set(current.skills.map((skill) => skill.id));
	const fresh = new Set(draft.newSkillIds);
	let merged: Graph = {
		skills: current.skills.map((skill) => {
			const drafted = draft.graph.skills.find((s) => s.id === skill.id);
			if (!drafted || skill.status === 'retired') return skill;
			return { ...skill, chunkIds: [...new Set([...skill.chunkIds, ...drafted.chunkIds])] };
		}),
		edges: current.edges
	};
	for (const skill of draft.graph.skills)
		if (fresh.has(skill.id) && !present.has(skill.id))
			merged = { ...merged, skills: [...merged.skills, skill] };
	const had = new Set(before.edges.map((edge) => `${edge.from}|${edge.to}|${edge.type}`));
	for (const edge of draft.graph.edges) {
		if (had.has(`${edge.from}|${edge.to}|${edge.type}`)) continue;
		const result = addEdge(merged, edge);
		if (result.ok) merged = result.graph;
	}
	return merged;
}

async function chunkHashOfDocuments(db: Db, courseId: string) {
	const chunks = await chunksForDrafting(db, courseId);
	const perDocument = new Map<string, string[]>();
	for (const chunk of chunks) {
		const list = perDocument.get(chunk.documentId) ?? [];
		list.push(`${chunk.ordinal}:${chunk.contentHash}`);
		perDocument.set(chunk.documentId, list);
	}
	return {
		chunks,
		hashes: new Map([...perDocument].map(([id, parts]) => [id, sha(parts.join('\n'))]))
	};
}

export class DraftBusy extends Error {
	constructor() {
		super('Another draft of this course is running');
		this.name = 'DraftBusy';
	}
}

/** How long the lease of a draft lasts without renewal; it is renewed four times as often. */
export const DRAFT_LEASE_MS = 10 * 60_000;

/**
 * One draft per course at a time. The draft holds a lease row, not a transaction: its model
 * calls may wait hours for a batch, and an open transaction would hold a connection and a
 * snapshot that long. The lease is renewed while the draft runs and runs out by itself when its
 * worker dies; the job that runs again (the same job run) takes it back at once. The commit
 * writes only while the lease is still held.
 *
 * A draft that finds the lease taken ends without drafting (DraftBusy, which the worker takes
 * for done). The draft that holds it hands over in its commit: it lets the lease go and queues
 * the draft of material that came in meanwhile, in the transaction that marks it done. A draft
 * that asks for the lease after that sees the material itself; one that asked before was busy
 * and its material is in the hash compared here. There is never a moment with the course's
 * drafting done and its new material neither drafted nor queued.
 */
export async function runDraftGraph(
	ctx: StageContext,
	input: { chunkSetHash: string }
): Promise<DraftResult | undefined> {
	const { db, courseId } = ctx;
	const name = `draft:${courseId}`;
	const holder = ctx.jobRunId;
	if (!(await takeLease(db, name, holder, DRAFT_LEASE_MS))) throw new DraftBusy();
	const renewal = setInterval(() => {
		renewLease(db, name, holder, DRAFT_LEASE_MS).catch(() => {});
	}, DRAFT_LEASE_MS / 4);
	let interrupted = false;
	const handOver = async (tx: Tx) => {
		await releaseLease(tx, name, holder);
		const current = await courseChunkSetHash(tx, courseId);
		if (current !== input.chunkSetHash)
			await ctx.enqueue(
				'ingest.draft-graph',
				{ courseId, chunkSetHash: current, after: holder },
				{ entityId: courseId, courseId, userId: ctx.userId }
			);
	};
	try {
		return await draftPending(
			ctx,
			async (tx) => {
				if (!(await holdsLease(tx, name, holder))) throw new DraftBusy();
			},
			handOver
		);
	} catch (error) {
		// A draft whose wait for a batch a shutdown cut short keeps its lease: it goes on after
		// the restart, and the lease runs out if it does not.
		interrupted = error instanceof Error && error.name === 'BatchWaitInterrupted';
		throw error;
	} finally {
		clearInterval(renewal);
		if (!interrupted) await releaseLease(db, name, holder).catch(() => {});
	}
}

async function draftPending(
	ctx: StageContext,
	stillHeld: (tx: Tx) => Promise<void>,
	handOver: (tx: Tx) => Promise<void>
): Promise<DraftResult | undefined> {
	const { db, courseId } = ctx;
	const { chunks, hashes } = await chunkHashOfDocuments(db, courseId);
	const done = new Map(
		(await db.select().from(documentDraft).where(eq(documentDraft.courseId, courseId))).map(
			(row) => [row.documentId, row.chunkHash]
		)
	);
	const pending = [...hashes].filter(([id, hash]) => done.get(id) !== hash).map(([id]) => id);
	if (pending.length === 0) {
		await ctx.commit(handOver);
		return undefined;
	}
	const existing = await loadGraph(db, courseId);
	const forDraft = chunks.filter((chunk) => pending.includes(chunk.documentId));
	const ids = await (ctx.newIds ?? newUuids)(db, Math.min(5000, forDraft.length * 4 + 50));
	const result = await draftGraph({
		gateway: ctx.gateway,
		embed: embedderOf(ctx),
		context: modelContext(ctx, 'course', courseId),
		chunks: forDraft,
		existing,
		totalChunkCount: chunks.length,
		newId: idSource(ids),
		onStep: (step, total) => ctx.progress(step, total)
	});
	const version = `${ingestSkillCandidates.id}@${ingestSkillCandidates.version}`;
	await ctx.commit(async (tx) => {
		await stillHeld(tx);
		await lockGraph(tx, courseId);
		const current = await loadGraph(tx, courseId);
		const merged = mergeDraft(current, existing, result);
		await saveGraph(tx, courseId, current, merged, version);
		const added = new Set(merged.skills.map((s) => s.id));
		const fresh = new Set(result.newSkillIds.filter((id) => added.has(id)));
		await saveMisconceptions(
			tx,
			result.misconceptions.filter((item) => fresh.has(item.skillId))
		);
		for (const id of pending)
			await tx
				.insert(documentDraft)
				.values({ documentId: id, courseId, chunkHash: hashes.get(id)! })
				.onConflictDoUpdate({
					target: documentDraft.documentId,
					set: { chunkHash: hashes.get(id)!, draftedAt: sql`now()` }
				});
		const course = await findCourse(tx, courseId);
		if (course && (course.status === 'draft' || course.status === 'processing'))
			await setCourseStatus(tx, courseId, 'review');
		await handOver(tx);
	});
	return result;
}

/**
 * The structural check of the stored graph, as the review screen shows it: cycles, skills
 * without a source, the number of skills for the amount of material, and (once tasks are
 * mapped) skills that take too large a share of the tasks or that no task tests.
 */
export async function reviewReport(db: Db, courseId: string): Promise<CheckReport> {
	const graph = await loadGraph(db, courseId);
	const { chunks } = await chunkHashOfDocuments(db, courseId);
	const coverage = await primaryTaskCounts(db, courseId);
	return checkGraph(graph, {
		skillRange: skillRangeFor(chunks.length),
		taskCoverage: coverage.totalTasks > 0 ? coverage : undefined
	});
}

// ------------------------------------------------------------------ map tasks and weights

export interface MapOutcome {
	mapped: number;
	fallbacks: number;
	unmappedExamTasks: string[];
	weights: Map<string, number>;
}

export async function runMapTasks(ctx: StageContext): Promise<MapOutcome> {
	const { db, courseId } = ctx;
	const skills = await listSkills(db, courseId, { status: 'approved' });
	const all = await tasksForMapping(db, courseId);
	const parents = new Set(
		all.map((task) => task.parentId).filter((id): id is string => id !== null)
	);
	// A task with sub-tasks is mapped through them.
	const leaves = all.filter((task) => !parents.has(task.id));
	const mapped = await mapTasksToSkills(
		ctx.gateway,
		embedderOf(ctx),
		skills.map((skill) => ({ id: skill.id, name: skill.name, descriptionMd: skill.descriptionMd })),
		leaves.map((task) => ({ id: task.id, label: task.label, promptMd: task.promptMd })),
		modelContext(ctx, 'course', courseId),
		(done, total) => ctx.progress(done, total + 1)
	);
	const weights = computeExamWeights(
		all
			.filter((task) => task.exam)
			.map((task) => ({
				id: task.id,
				parentId: task.parentId,
				points: task.points
			})),
		mapped.mappings
	);
	const rows = taskShares(mapped.mappings).map((share) => ({
		sourceTaskId: share.taskId,
		skillId: share.skillId,
		role: share.role,
		share: share.share
	}));
	await ctx.commit((tx) => saveMappingAndWeights(tx, courseId, rows, weights.weights));
	return {
		mapped: leaves.length,
		fallbacks: mapped.fallbacks.length,
		unmappedExamTasks: weights.unmappedTasks,
		weights: weights.weights
	};
}

/**
 * Queues the parse of a stored file. The upload calls it (through the hook of the web app); a
 * retry of a file that stayed `uploaded` calls it again, and nothing repeats if the parse has
 * succeeded already.
 */
export function enqueueParse(
	enqueue: Enqueue,
	document: { id: string; courseId: string; sha256: string },
	userId: string | null
): Promise<{ outcome: EnqueueOutcome }> {
	return enqueue(
		'ingest.parse',
		{ courseId: document.courseId, documentId: document.id, sha256: document.sha256 },
		{ entityId: document.id, courseId: document.courseId, userId }
	);
}
