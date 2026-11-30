import { error } from '@sveltejs/kit';
import { canReadSource } from '@teach/core';
import { findSourceDocument, type Db } from '@teach/db';
import { StorageError, type StorageDriver } from '@teach/storage';
import { isId, requireMember, type CourseEvent } from './access.ts';

export interface FileDeps {
	db: Db;
	storage: StorageDriver;
}

/** The types a browser may show in the page. Everything else is offered as a download. */
const inline = new Set(['application/pdf', 'image/png', 'image/jpeg']);

/** A filename for the header: the name as a person knows it, encoded as RFC 8187 says. */
function disposition(kind: 'inline' | 'attachment', filename: string): string {
	const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
	return `${kind}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

/**
 * The bytes of one source file, for a member of its course whose role may see it. Everyone else
 * gets the same 404: a person who is not a member, a file of another course, a file that does
 * not exist, and an exam that this role may not read look alike, so that the answer does not say
 * which exams there are. The held-out mock exam is served to nobody.
 */
export async function serveSourceFile(
	deps: FileDeps,
	event: CourseEvent,
	courseId: string,
	documentId: string
): Promise<Response> {
	const { role } = await requireMember(deps.db, event, courseId);
	if (!isId(documentId)) error(404, 'Not found');
	const document = await findSourceDocument(deps.db, courseId, documentId);
	if (document === undefined || !canReadSource(role, document)) error(404, 'Not found');

	let opened: Awaited<ReturnType<StorageDriver['open']>>;
	try {
		opened = await deps.storage.open(document.storageKey);
	} catch (thrown) {
		if (thrown instanceof StorageError && thrown.code === 'not_found') error(404, 'Not found');
		error(500, 'The file could not be read');
	}

	const showInPage = inline.has(document.mime);
	return new Response(opened.stream, {
		headers: {
			// What was sniffed when it was stored, never what the sender said.
			'content-type': showInPage ? document.mime : 'application/octet-stream',
			'content-length': String(opened.size),
			'content-disposition': disposition(showInPage ? 'inline' : 'attachment', document.filename),
			'x-content-type-options': 'nosniff',
			'cache-control': 'private, no-store'
		}
	});
}
