import { serveSourceFile } from '#lib/server/courses/files.ts';
import { fileDeps } from '#lib/server/courses/services.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
	serveSourceFile(fileDeps(), event, event.params.id, event.params.docId);
