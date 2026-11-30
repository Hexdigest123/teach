import { authorDeps } from '#lib/server/author/services.ts';
import { approveBatchAction, loadBulk, sampleAction } from '#lib/server/templates-review/review.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadBulk(authorDeps(), event, event.params.id, event.params.batchId);

export const actions = {
	looked: (event) =>
		sampleAction(authorDeps(), event, event.params.id, event.params.batchId, 'looked'),
	reject: (event) =>
		sampleAction(authorDeps(), event, event.params.id, event.params.batchId, 'reject'),
	approve: (event) => approveBatchAction(authorDeps(), event, event.params.id, event.params.batchId)
} satisfies Actions;
