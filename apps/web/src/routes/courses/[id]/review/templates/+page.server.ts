import { authorDeps } from '#lib/server/author/services.ts';
import { loadReviewTemplates, startBulkAction } from '#lib/server/templates-review/review.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadReviewTemplates(authorDeps(), event, event.params.id);

export const actions = {
	bulk: (event) => startBulkAction(authorDeps(), event, event.params.id)
} satisfies Actions;
