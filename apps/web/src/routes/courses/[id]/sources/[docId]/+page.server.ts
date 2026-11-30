import { correctPageAction, loadParsePreview } from '#lib/server/review/pages.ts';
import { reviewDeps } from '#lib/server/review/deps.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadParsePreview(reviewDeps(), event, event.params.id, event.params.docId);

export const actions = {
	correct: (event) => correctPageAction(reviewDeps(), event, event.params.id, event.params.docId)
} satisfies Actions;
