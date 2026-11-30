import { canReadSource, type CourseMemberRole } from '@teach/core';
import { and, asc, cosineDistance, eq, gt, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Executor } from '../client';
import {
	skill,
	sourceChunk,
	sourceDocument,
	sourcePage,
	sourceTask,
	sourceTaskSkill
} from '../schema';
import type { chunkKinds, mappingRoles, pageMethods } from '../schema';

/**
 * Queries of the ingestion pipeline: pages, chunks, tasks and the mapping of tasks to skills.
 *
 * Two kinds of function live here, and the names say which. The `review` functions feed
 * screens and responses: they take the role of the person and return nothing of a document
 * that role may not read, so the held-out mock exam (and an exam nobody has classified) is in
 * no answer to any role. The `pipeline` functions are for jobs, which must see the mock exam
 * to map its tasks and count its points; nothing they return reaches a person.
 */

export type SourcePage = typeof sourcePage.$inferSelect;
export type SourceChunk = Omit<typeof sourceChunk.$inferSelect, 'embedding'>;
export type SourceTask = typeof sourceTask.$inferSelect;

type DocumentAccess = Pick<typeof sourceDocument.$inferSelect, 'id' | 'kind' | 'examRole'>;

async function courseDocuments(db: Executor, courseId: string): Promise<DocumentAccess[]> {
	return db
		.select({ id: sourceDocument.id, kind: sourceDocument.kind, examRole: sourceDocument.examRole })
		.from(sourceDocument)
		.where(eq(sourceDocument.courseId, courseId));
}

/** The documents of a course that a person in `role` may read. The mock exam is never one. */
export async function readableDocumentIds(
	db: Executor,
	courseId: string,
	role: CourseMemberRole
): Promise<string[]> {
	const documents = await courseDocuments(db, courseId);
	return documents.filter((doc) => canReadSource(role, doc)).map((doc) => doc.id);
}

/**
 * The documents the skill graph is drafted from: everything but the held-out exam. A mock
 * exam, and an exam that nobody has given a role, is not material to teach from.
 */
export async function draftableDocumentIds(db: Executor, courseId: string): Promise<string[]> {
	const documents = await courseDocuments(db, courseId);
	return documents
		.filter((doc) => !(doc.kind === 'exam' && (doc.examRole === null || doc.examRole === 'mock')))
		.map((doc) => doc.id);
}

// ---------------------------------------------------------------- pages

export interface NewPage {
	number: number;
	markdown: string;
	textLayer: string | null;
	confidence: number;
	method: (typeof pageMethods)[number];
	needsReview: boolean;
	imageKey: string | null;
}

/**
 * Stores the pages of a parse. Parsing the same document again replaces the pages that nobody
 * has corrected and leaves the corrected ones alone, so a rerun cannot undo a person's work.
 */
export async function savePages(
	db: Executor,
	document: { id: string; courseId: string },
	pages: readonly NewPage[]
): Promise<void> {
	for (const page of pages) {
		await db
			.insert(sourcePage)
			.values({ ...page, documentId: document.id, courseId: document.courseId })
			.onConflictDoUpdate({
				target: [sourcePage.documentId, sourcePage.number],
				set: {
					markdown: page.markdown,
					textLayer: page.textLayer,
					confidence: page.confidence,
					method: page.method,
					needsReview: page.needsReview,
					imageKey: page.imageKey,
					updatedAt: sql`now()`
				},
				setWhere: eq(sourcePage.corrected, false)
			});
	}
	await db
		.delete(sourcePage)
		.where(
			and(
				eq(sourcePage.documentId, document.id),
				notInArray(sourcePage.number, pages.length > 0 ? pages.map((page) => page.number) : [-1])
			)
		);
}

/** The pages the pipeline segments: every page of one document, in order. */
export async function pagesForPipeline(db: Executor, documentId: string): Promise<SourcePage[]> {
	return db
		.select()
		.from(sourcePage)
		.where(eq(sourcePage.documentId, documentId))
		.orderBy(asc(sourcePage.number));
}

/** The parse preview of one document, or nothing when the role may not read it. */
export async function reviewPages(
	db: Executor,
	courseId: string,
	role: CourseMemberRole,
	documentId: string
): Promise<SourcePage[]> {
	const readable = await readableDocumentIds(db, courseId, role);
	if (!readable.includes(documentId)) return [];
	return db
		.select()
		.from(sourcePage)
		.where(and(eq(sourcePage.courseId, courseId), eq(sourcePage.documentId, documentId)))
		.orderBy(asc(sourcePage.number));
}

/**
 * A person fixes a page. The text the parser made is kept the first time, so the share of
 * pages that needed correction can be counted. Returns false for a page the role may not read.
 */
export async function correctPage(
	db: Executor,
	courseId: string,
	role: CourseMemberRole,
	documentId: string,
	number: number,
	markdown: string
): Promise<boolean> {
	const readable = await readableDocumentIds(db, courseId, role);
	if (!readable.includes(documentId)) return false;
	const rows = await db
		.update(sourcePage)
		.set({
			markdown,
			originalMarkdown: sql`coalesce(${sourcePage.originalMarkdown}, ${sourcePage.markdown})`,
			corrected: true,
			needsReview: false,
			updatedAt: sql`now()`
		})
		.where(
			and(
				eq(sourcePage.courseId, courseId),
				eq(sourcePage.documentId, documentId),
				eq(sourcePage.number, number)
			)
		)
		.returning({ id: sourcePage.id });
	return rows.length > 0;
}

/** How many pages of a document were parsed, need a look and have been corrected. */
export async function pageCounts(
	db: Executor,
	documentId: string
): Promise<{ pages: number; needingReview: number; corrected: number }> {
	const [row] = await db
		.select({
			pages: sql<number>`count(*)::int`,
			needingReview: sql<number>`count(*) filter (where ${sourcePage.needsReview})::int`,
			corrected: sql<number>`count(*) filter (where ${sourcePage.corrected})::int`
		})
		.from(sourcePage)
		.where(eq(sourcePage.documentId, documentId));
	return row ?? { pages: 0, needingReview: 0, corrected: 0 };
}

export async function markParsed(
	db: Executor,
	documentId: string,
	parse: { pageCount: number; parser: string; parserVersion: string }
): Promise<void> {
	await db
		.update(sourceDocument)
		.set({
			parseStatus: 'parsed',
			pageCount: parse.pageCount,
			parser: parse.parser,
			parserVersion: parse.parserVersion
		})
		.where(eq(sourceDocument.id, documentId));
}

export async function markParseFailed(db: Executor, documentId: string): Promise<void> {
	await db
		.update(sourceDocument)
		.set({ parseStatus: 'failed' })
		.where(eq(sourceDocument.id, documentId));
}

export async function markParsing(db: Executor, documentId: string): Promise<void> {
	await db
		.update(sourceDocument)
		.set({ parseStatus: 'parsing' })
		.where(eq(sourceDocument.id, documentId));
}

// ---------------------------------------------------------------- chunks

export interface NewChunk {
	ordinal: number;
	pageFrom: number;
	pageTo: number;
	kind: (typeof chunkKinds)[number];
	contentMd: string;
	contentHash: string;
	embedding: number[] | null;
}

const withoutEmbedding = {
	id: sourceChunk.id,
	documentId: sourceChunk.documentId,
	courseId: sourceChunk.courseId,
	ordinal: sourceChunk.ordinal,
	pageFrom: sourceChunk.pageFrom,
	pageTo: sourceChunk.pageTo,
	kind: sourceChunk.kind,
	contentMd: sourceChunk.contentMd,
	contentHash: sourceChunk.contentHash,
	createdAt: sourceChunk.createdAt
};

/**
 * Stores the chunks of a document by position. A chunk whose text is unchanged keeps its id and
 * its embedding, because skills point to chunk ids; a changed one is updated in place; chunks
 * beyond the new end are removed.
 */
export async function saveChunks(
	db: Executor,
	document: { id: string; courseId: string },
	chunks: readonly NewChunk[]
): Promise<void> {
	for (const chunk of chunks) {
		await db
			.insert(sourceChunk)
			.values({ ...chunk, documentId: document.id, courseId: document.courseId })
			.onConflictDoUpdate({
				target: [sourceChunk.documentId, sourceChunk.ordinal],
				set: {
					pageFrom: chunk.pageFrom,
					pageTo: chunk.pageTo,
					kind: chunk.kind,
					contentMd: chunk.contentMd,
					contentHash: chunk.contentHash,
					embedding: chunk.embedding
				},
				setWhere: sql`${sourceChunk.contentHash} <> ${chunk.contentHash}`
			});
	}
	await db
		.delete(sourceChunk)
		.where(and(eq(sourceChunk.documentId, document.id), gt(sourceChunk.ordinal, chunks.length)));
}

/** The chunks of a document that still have no embedding, for the job that fills them. */
export async function chunksWithoutEmbedding(
	db: Executor,
	documentId: string
): Promise<{ id: string; contentMd: string }[]> {
	return db
		.select({ id: sourceChunk.id, contentMd: sourceChunk.contentMd })
		.from(sourceChunk)
		.where(and(eq(sourceChunk.documentId, documentId), isNull(sourceChunk.embedding)))
		.orderBy(asc(sourceChunk.ordinal));
}

export async function setChunkEmbeddings(
	db: Executor,
	embeddings: readonly { id: string; embedding: number[] }[]
): Promise<void> {
	for (const { id, embedding } of embeddings)
		await db.update(sourceChunk).set({ embedding }).where(eq(sourceChunk.id, id));
}

export async function chunksForPipeline(db: Executor, documentId: string): Promise<SourceChunk[]> {
	return db
		.select(withoutEmbedding)
		.from(sourceChunk)
		.where(eq(sourceChunk.documentId, documentId))
		.orderBy(asc(sourceChunk.ordinal));
}

/** The chunks the skill graph is drafted from, in document order. Never the held-out exam. */
export async function chunksForDrafting(db: Executor, courseId: string): Promise<SourceChunk[]> {
	const documents = await draftableDocumentIds(db, courseId);
	if (documents.length === 0) return [];
	return db
		.select(withoutEmbedding)
		.from(sourceChunk)
		.innerJoin(sourceDocument, eq(sourceDocument.id, sourceChunk.documentId))
		.where(and(eq(sourceChunk.courseId, courseId), inArray(sourceChunk.documentId, documents)))
		.orderBy(asc(sourceDocument.createdAt), asc(sourceDocument.id), asc(sourceChunk.ordinal));
}

/** The chunks a person in `role` may see, optionally of one document. */
export async function reviewChunks(
	db: Executor,
	courseId: string,
	role: CourseMemberRole,
	documentId?: string
): Promise<SourceChunk[]> {
	const readable = await readableDocumentIds(db, courseId, role);
	const ids = documentId === undefined ? readable : readable.filter((id) => id === documentId);
	if (ids.length === 0) return [];
	return db
		.select(withoutEmbedding)
		.from(sourceChunk)
		.where(and(eq(sourceChunk.courseId, courseId), inArray(sourceChunk.documentId, ids)))
		.orderBy(asc(sourceChunk.documentId), asc(sourceChunk.ordinal));
}

/**
 * The chunks nearest to an embedding, for citations and skill mapping, of the documents the
 * role may read only. The index is filtered by course first, as docs 05 asks.
 */
export async function nearestChunks(
	db: Executor,
	courseId: string,
	role: CourseMemberRole,
	embedding: number[],
	limit: number
): Promise<(SourceChunk & { distance: number })[]> {
	const readable = await readableDocumentIds(db, courseId, role);
	if (readable.length === 0) return [];
	const distance = cosineDistance(sourceChunk.embedding, embedding);
	const rows = await db
		.select({ ...withoutEmbedding, distance })
		.from(sourceChunk)
		.where(and(eq(sourceChunk.courseId, courseId), inArray(sourceChunk.documentId, readable)))
		.orderBy(distance)
		.limit(Math.min(Math.max(1, limit), 50));
	return rows.map((row) => ({ ...row, distance: Number(row.distance) }));
}

// ---------------------------------------------------------------- tasks

export interface NewTask {
	ordinal: number;
	role: 'task' | 'solution';
	/** The ordinal of the parent task in the same document, for a sub-task. */
	parentOrdinal: number | null;
	label: string;
	promptMd: string;
	solutionMd: string | null;
	points: number | null;
	pageFrom: number;
	pageTo: number;
	paired: 'label' | 'similarity' | null;
}

/**
 * Stores the tasks of a document by position, parents before their sub-tasks. A task keeps its
 * id when it is stored again, so the mapping to skills survives.
 */
export async function saveTasks(
	db: Executor,
	document: { id: string; courseId: string },
	tasks: readonly NewTask[]
): Promise<void> {
	const ids = new Map<number, string>();
	for (const task of [...tasks].sort((a, b) => a.ordinal - b.ordinal)) {
		const { parentOrdinal, ...fields } = task;
		const parentId = parentOrdinal === null ? null : (ids.get(parentOrdinal) ?? null);
		const [row] = await db
			.insert(sourceTask)
			.values({ ...fields, parentId, documentId: document.id, courseId: document.courseId })
			.onConflictDoUpdate({
				target: [sourceTask.documentId, sourceTask.ordinal],
				set: { ...fields, parentId }
			})
			.returning({ id: sourceTask.id });
		ids.set(task.ordinal, row!.id);
	}
	await db
		.delete(sourceTask)
		.where(and(eq(sourceTask.documentId, document.id), gt(sourceTask.ordinal, tasks.length)));
}

export async function tasksForPipeline(db: Executor, documentId: string): Promise<SourceTask[]> {
	return db
		.select()
		.from(sourceTask)
		.where(eq(sourceTask.documentId, documentId))
		.orderBy(asc(sourceTask.ordinal));
}

/** The tasks a person in `role` may see. The tasks of the mock exam are not among them. */
export async function reviewTasks(
	db: Executor,
	courseId: string,
	role: CourseMemberRole
): Promise<SourceTask[]> {
	const readable = await readableDocumentIds(db, courseId, role);
	if (readable.length === 0) return [];
	return db
		.select()
		.from(sourceTask)
		.where(
			and(
				eq(sourceTask.courseId, courseId),
				eq(sourceTask.role, 'task'),
				inArray(sourceTask.documentId, readable)
			)
		)
		.orderBy(asc(sourceTask.documentId), asc(sourceTask.ordinal));
}

export interface PipelineTask {
	id: string;
	documentId: string;
	parentId: string | null;
	label: string;
	promptMd: string;
	points: number | null;
	/** True for a task of a document of kind `exam`, whatever its role. */
	exam: boolean;
}

/**
 * Every task of the course, the held-out exam's included: the pipeline maps them and counts
 * their points for the exam weights. Never pass the result to a screen or a response.
 */
export async function tasksForMapping(db: Executor, courseId: string): Promise<PipelineTask[]> {
	const rows = await db
		.select({
			id: sourceTask.id,
			documentId: sourceTask.documentId,
			parentId: sourceTask.parentId,
			label: sourceTask.label,
			promptMd: sourceTask.promptMd,
			points: sourceTask.points,
			kind: sourceDocument.kind
		})
		.from(sourceTask)
		.innerJoin(sourceDocument, eq(sourceDocument.id, sourceTask.documentId))
		.where(and(eq(sourceTask.courseId, courseId), eq(sourceTask.role, 'task')))
		.orderBy(asc(sourceDocument.createdAt), asc(sourceDocument.id), asc(sourceTask.ordinal));
	return rows.map(({ kind, ...row }) => ({ ...row, exam: kind === 'exam' }));
}

export interface TaskMapping {
	sourceTaskId: string;
	skillId: string;
	role: (typeof mappingRoles)[number];
	share: number;
}

/** Replaces the mapping of the tasks of a course, and sets the exam weight of every skill. */
export async function saveMappingAndWeights(
	db: Executor,
	courseId: string,
	mappings: readonly TaskMapping[],
	weights: ReadonlyMap<string, number>
): Promise<void> {
	const tasks = await db
		.select({ id: sourceTask.id })
		.from(sourceTask)
		.where(and(eq(sourceTask.courseId, courseId), eq(sourceTask.role, 'task')));
	if (tasks.length > 0)
		await db.delete(sourceTaskSkill).where(
			inArray(
				sourceTaskSkill.sourceTaskId,
				tasks.map((task) => task.id)
			)
		);
	if (mappings.length > 0) await db.insert(sourceTaskSkill).values([...mappings]);
	const skills = await db.select({ id: skill.id }).from(skill).where(eq(skill.courseId, courseId));
	for (const { id } of skills)
		await db
			.update(skill)
			.set({ examWeight: Math.min(1, Math.max(0, weights.get(id) ?? 0)) })
			.where(eq(skill.id, id));
}

/** How many tasks of the course each skill is the primary skill of, for the structural check. */
export async function primaryTaskCounts(
	db: Executor,
	courseId: string
): Promise<{ totalTasks: number; perSkill: Map<string, number> }> {
	const rows = await db
		.select({ skillId: sourceTaskSkill.skillId, count: sql<number>`count(*)::int` })
		.from(sourceTaskSkill)
		.innerJoin(sourceTask, eq(sourceTask.id, sourceTaskSkill.sourceTaskId))
		.where(and(eq(sourceTask.courseId, courseId), eq(sourceTaskSkill.role, 'primary')))
		.groupBy(sourceTaskSkill.skillId);
	const perSkill = new Map(rows.map((row) => [row.skillId, row.count]));
	return { totalTasks: [...perSkill.values()].reduce((a, b) => a + b, 0), perSkill };
}

export interface PairingRow {
	id: string;
	documentId: string;
	documentKind: string;
	role: 'task' | 'solution';
	label: string;
	parentLabel: string | null;
	text: string;
	points: number | null;
	pageFrom: number;
	pageTo: number;
}

/** The tasks and the found solutions of a course, for pairing them. Internal to the pipeline. */
export async function rowsForPairing(db: Executor, courseId: string): Promise<PairingRow[]> {
	const parent = alias(sourceTask, 'parent_task');
	const rows = await db
		.select({
			id: sourceTask.id,
			documentId: sourceTask.documentId,
			documentKind: sourceDocument.kind,
			role: sourceTask.role,
			label: sourceTask.label,
			parentLabel: parent.label,
			text: sourceTask.promptMd,
			points: sourceTask.points,
			pageFrom: sourceTask.pageFrom,
			pageTo: sourceTask.pageTo
		})
		.from(sourceTask)
		.innerJoin(sourceDocument, eq(sourceDocument.id, sourceTask.documentId))
		.leftJoin(parent, eq(parent.id, sourceTask.parentId))
		.where(eq(sourceTask.courseId, courseId))
		.orderBy(asc(sourceDocument.createdAt), asc(sourceDocument.id), asc(sourceTask.ordinal));
	return rows as PairingRow[];
}

/** Writes who has which solution: every task row of the course gets its solution or none. */
export async function savePairing(
	db: Executor,
	pairs: readonly {
		taskId: string;
		solutionMd: string | null;
		paired: 'label' | 'similarity' | null;
	}[]
): Promise<void> {
	for (const pair of pairs)
		await db
			.update(sourceTask)
			.set({ solutionMd: pair.solutionMd, paired: pair.paired })
			.where(eq(sourceTask.id, pair.taskId));
}

// ---------------------------------------------------------------- review additions

export interface ReviewMappingRow {
	sourceTaskId: string;
	skillId: string;
	role: (typeof mappingRoles)[number];
	share: number;
}

/**
 * Which skills the tasks that a person in `role` may see are mapped to. A task of the mock exam
 * is not among them, and neither is the skill it was mapped to on its account.
 */
export async function reviewMapping(
	db: Executor,
	courseId: string,
	role: CourseMemberRole
): Promise<ReviewMappingRow[]> {
	const readable = await readableDocumentIds(db, courseId, role);
	if (readable.length === 0) return [];
	const rows = await db
		.select({
			sourceTaskId: sourceTaskSkill.sourceTaskId,
			skillId: sourceTaskSkill.skillId,
			role: sourceTaskSkill.role,
			share: sourceTaskSkill.share
		})
		.from(sourceTaskSkill)
		.innerJoin(sourceTask, eq(sourceTask.id, sourceTaskSkill.sourceTaskId))
		.where(and(eq(sourceTask.courseId, courseId), inArray(sourceTask.documentId, readable)));
	return rows as ReviewMappingRow[];
}

/** Chunks by id, of the documents the role may read: the passages a skill points back to. */
export async function reviewChunksByIds(
	db: Executor,
	courseId: string,
	role: CourseMemberRole,
	ids: readonly string[]
): Promise<SourceChunk[]> {
	if (ids.length === 0) return [];
	const readable = await readableDocumentIds(db, courseId, role);
	if (readable.length === 0) return [];
	return db
		.select(withoutEmbedding)
		.from(sourceChunk)
		.where(
			and(
				eq(sourceChunk.courseId, courseId),
				inArray(sourceChunk.documentId, readable),
				inArray(sourceChunk.id, [...ids])
			)
		)
		.orderBy(asc(sourceChunk.documentId), asc(sourceChunk.ordinal));
}

/** How many pages the parse was unsure of and nobody has corrected, in the documents the role may read. */
export async function countPagesToCheck(
	db: Executor,
	courseId: string,
	role: CourseMemberRole
): Promise<number> {
	const readable = await readableDocumentIds(db, courseId, role);
	if (readable.length === 0) return 0;
	const [row] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(sourcePage)
		.where(
			and(
				eq(sourcePage.courseId, courseId),
				inArray(sourcePage.documentId, readable),
				eq(sourcePage.needsReview, true),
				eq(sourcePage.corrected, false)
			)
		);
	return row?.count ?? 0;
}

/**
 * Every mapping of the course, the held-out exam's included, for recomputing exam weights after
 * a person has changed one. Internal to the pipeline: never pass the result to a screen.
 */
export async function mappingsForPipeline(
	db: Executor,
	courseId: string
): Promise<ReviewMappingRow[]> {
	const rows = await db
		.select({
			sourceTaskId: sourceTaskSkill.sourceTaskId,
			skillId: sourceTaskSkill.skillId,
			role: sourceTaskSkill.role,
			share: sourceTaskSkill.share
		})
		.from(sourceTaskSkill)
		.innerJoin(sourceTask, eq(sourceTask.id, sourceTaskSkill.sourceTaskId))
		.where(eq(sourceTask.courseId, courseId));
	return rows as ReviewMappingRow[];
}
