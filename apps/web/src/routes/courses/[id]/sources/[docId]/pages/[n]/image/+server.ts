import { reviewDeps } from '#lib/server/review/deps.ts';
import { servePageImage } from '#lib/server/review/pages.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
	servePageImage(reviewDeps(), event, event.params.id, event.params.docId, event.params.n);
