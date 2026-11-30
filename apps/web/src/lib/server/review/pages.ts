import { createHash } from 'node:crypto';
import { error, fail } from '@sveltejs/kit';
import { canReadSource } from '@teach/core';
import { correctPage, findSourceDocument, reviewPages } from '@teach/db';
import { StorageError } from '@teach/storage';
import { isId, requireSourceManager, type CourseEvent } from '../courses/access.ts';
import type { ReviewDeps } from './deps.ts';

/** The longest text of one page that a correction may store. */
export const maxPageText = 200_000;

export interface PreviewPage {
	number: number;
	markdown: string;
	/** The text layer of the file, when the page was read by a model and a person wants to compare. */
	textLayer: string | null;
	confidence: number;
	method: string;
	needsReview: boolean;
	corrected: boolean;
	/** Whether the original text is kept, so that it can be shown next to the corrected one. */
	original: string | null;
	hasImage: boolean;
}

/**
 * The parse preview of one document: the pages with their text, which of them the parse was unsure
 * of, and which a person has corrected. A document that this role may not read, such as the
 * held-out exam, is a 404 like a document that does not exist.
 */
export async function loadParsePreview(
	deps: ReviewDeps,
	event: CourseEvent,
	courseId: string,
	documentId: string
) {
	const { membership, role } = await requireSourceManager(deps.db, event, courseId);
	if (!isId(documentId)) error(404, 'Not found');
	const document = await findSourceDocument(deps.db, courseId, documentId);
	if (document === undefined || !canReadSource(role, document)) error(404, 'Not found');
	const pages = await reviewPages(deps.db, courseId, role, documentId);
	const rows: PreviewPage[] = pages.map((page) => ({
		number: page.number,
		markdown: page.markdown,
		textLayer: page.textLayer,
		confidence: page.confidence,
		method: page.method,
		needsReview: page.needsReview && !page.corrected,
		corrected: page.corrected,
		original: page.originalMarkdown,
		hasImage: page.imageKey !== null
	}));
	const asked = Number(event.url.searchParams.get('page'));
	const first = rows.find((row) => row.needsReview)?.number ?? rows[0]?.number ?? 1;
	const current = rows.some((row) => row.number === asked) ? asked : first;
	return {
		course: { id: membership.course.id, title: membership.course.title },
		document: {
			id: document.id,
			filename: document.filename,
			parseStatus: document.parseStatus,
			parser: document.parser,
			pageCount: document.pageCount
		},
		pages: rows,
		current,
		counts: {
			pages: rows.length,
			needReview: rows.filter((row) => row.needsReview).length,
			corrected: rows.filter((row) => row.corrected).length
		}
	};
}

/**
 * Stores a person's text for one page. The text the parser made is kept the first time, so that
 * the share of pages that needed correction can be counted. What was made from the document
 * afterwards (chunks, tasks, skills) is made again for it: the steps after the parse are queued with
 * a hash of the pages, which only a changed text can make new.
 */
export async function correctPageAction(
	deps: ReviewDeps,
	event: CourseEvent & { request: Request },
	courseId: string,
	documentId: string
) {
	const { user, role } = await requireSourceManager(deps.db, event, courseId);
	if (!isId(documentId)) error(404, 'Not found');
	const document = await findSourceDocument(deps.db, courseId, documentId);
	if (document === undefined || !canReadSource(role, document)) error(404, 'Not found');
	let data: FormData;
	try {
		data = await event.request.formData();
	} catch {
		return fail(400, { form: 'correct' as const, problem: 'invalid_form' as const });
	}
	const number = Number(data.get('page'));
	const markdown = data.get('markdown');
	if (!Number.isInteger(number) || number < 1 || typeof markdown !== 'string')
		return fail(400, { form: 'correct' as const, problem: 'invalid_form' as const });
	if (markdown.length > maxPageText)
		return fail(413, { form: 'correct' as const, problem: 'too_long' as const });
	const text = markdown.replace(/\r\n?/g, '\n');
	if (!(await correctPage(deps.db, courseId, role, documentId, number, text)))
		error(404, 'Not found');

	// Queue what follows, keyed by a hash of every page's text, so that the same text queues nothing.
	const pages = await reviewPages(deps.db, courseId, role, documentId);
	const pagesHash = createHash('sha256')
		.update(pages.map((page) => `${page.number}\n${page.markdown}`).join('\n\u0000\n'))
		.digest('hex');
	const queued = await deps
		.enqueue(
			'ingest.segment',
			{ courseId, documentId, sha256: document.sha256, pagesHash },
			{ entityId: documentId, courseId, userId: user.id }
		)
		.then(
			(result) => result.outcome === 'queued',
			() => false
		);
	return { form: 'correct' as const, done: true as const, page: number, queued };
}

/** The image of one page, for the people who may read the document. */
export async function servePageImage(
	deps: ReviewDeps,
	event: CourseEvent,
	courseId: string,
	documentId: string,
	pageNumber: string
): Promise<Response> {
	const { role } = await requireSourceManager(deps.db, event, courseId);
	const number = Number(pageNumber);
	if (!isId(documentId) || !Number.isInteger(number) || number < 1) error(404, 'Not found');
	const pages = await reviewPages(deps.db, courseId, role, documentId);
	const key = pages.find((page) => page.number === number)?.imageKey;
	if (key === undefined || key === null) error(404, 'Not found');
	try {
		const opened = await deps.storage.open(key);
		return new Response(opened.stream, {
			headers: {
				'content-type': 'image/png',
				'content-length': String(opened.size),
				'x-content-type-options': 'nosniff',
				'cache-control': 'private, max-age=300'
			}
		});
	} catch (thrown) {
		if (thrown instanceof StorageError && thrown.code === 'not_found') error(404, 'Not found');
		error(500, 'The image could not be read');
	}
}
