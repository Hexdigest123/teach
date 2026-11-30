import type { ExamRole, ParseStatus, SourceKind } from '@teach/core';
import { and, asc, eq } from 'drizzle-orm';
import type { Executor } from '../client';
import { sourceDocument } from '../schema';

export type SourceDocument = typeof sourceDocument.$inferSelect;

export interface NewSourceDocument {
	courseId: string;
	kind: SourceKind;
	/** Required for an exam and refused for anything else. */
	examRole?: ExamRole | null;
	filename: string;
	mime: string;
	bytes: number;
	sha256: string;
	storageKey: string;
	pageCount?: number | null;
	uploadedBy: string | null;
}

/**
 * Records an uploaded file in state `uploaded`. When the course already has a file with the
 * same hash nothing is written and that file is returned with `created: false`.
 */
export async function insertSourceDocument(
	db: Executor,
	input: NewSourceDocument
): Promise<{ document: SourceDocument; created: boolean }> {
	const [row] = await db
		.insert(sourceDocument)
		.values({
			courseId: input.courseId,
			kind: input.kind,
			examRole: input.examRole ?? null,
			filename: input.filename,
			mime: input.mime,
			bytes: input.bytes,
			sha256: input.sha256,
			storageKey: input.storageKey,
			pageCount: input.pageCount ?? null,
			uploadedBy: input.uploadedBy
		})
		.onConflictDoNothing({ target: [sourceDocument.courseId, sourceDocument.sha256] })
		.returning();
	if (row !== undefined) return { document: row, created: true };
	const [existing] = await db
		.select()
		.from(sourceDocument)
		.where(
			and(eq(sourceDocument.courseId, input.courseId), eq(sourceDocument.sha256, input.sha256))
		)
		.limit(1);
	return { document: existing!, created: false };
}

/** The sources of a course, oldest first, which is the order they were uploaded in. */
export async function listSourceDocuments(
	db: Executor,
	courseId: string
): Promise<SourceDocument[]> {
	return db
		.select()
		.from(sourceDocument)
		.where(eq(sourceDocument.courseId, courseId))
		.orderBy(asc(sourceDocument.createdAt), asc(sourceDocument.id));
}

/** One source of one course. A source of another course is not found. */
export async function findSourceDocument(
	db: Executor,
	courseId: string,
	id: string
): Promise<SourceDocument | undefined> {
	const [row] = await db
		.select()
		.from(sourceDocument)
		.where(and(eq(sourceDocument.courseId, courseId), eq(sourceDocument.id, id)))
		.limit(1);
	return row;
}

/** Sets what a source is and, for an exam, what it is used for. */
export async function classifySourceDocument(
	db: Executor,
	courseId: string,
	id: string,
	kind: SourceKind,
	examRole: ExamRole | null
): Promise<SourceDocument | undefined> {
	const [row] = await db
		.update(sourceDocument)
		.set({ kind, examRole: kind === 'exam' ? examRole : null })
		.where(and(eq(sourceDocument.courseId, courseId), eq(sourceDocument.id, id)))
		.returning();
	return row;
}

export async function setParseStatus(
	db: Executor,
	courseId: string,
	id: string,
	parseStatus: ParseStatus
): Promise<void> {
	await db
		.update(sourceDocument)
		.set({ parseStatus })
		.where(and(eq(sourceDocument.courseId, courseId), eq(sourceDocument.id, id)));
}

export async function deleteSourceDocument(
	db: Executor,
	courseId: string,
	id: string
): Promise<SourceDocument | undefined> {
	const [row] = await db
		.delete(sourceDocument)
		.where(and(eq(sourceDocument.courseId, courseId), eq(sourceDocument.id, id)))
		.returning();
	return row;
}
