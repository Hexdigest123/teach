import { graphEditAction, loadGraphReview } from '#lib/server/review/graph.ts';
import { reviewDeps } from '#lib/server/review/deps.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadGraphReview(reviewDeps(), event, event.params.id);

export const actions = {
	rename: (event) => graphEditAction(reviewDeps(), event, event.params.id, 'rename'),
	merge: (event) => graphEditAction(reviewDeps(), event, event.params.id, 'merge'),
	split: (event) => graphEditAction(reviewDeps(), event, event.params.id, 'split'),
	addEdge: (event) => graphEditAction(reviewDeps(), event, event.params.id, 'addEdge'),
	removeEdge: (event) => graphEditAction(reviewDeps(), event, event.params.id, 'removeEdge'),
	remove: (event) => graphEditAction(reviewDeps(), event, event.params.id, 'remove'),
	approve: (event) => graphEditAction(reviewDeps(), event, event.params.id, 'approve'),
	approveAll: (event) => graphEditAction(reviewDeps(), event, event.params.id, 'approveAll')
} satisfies Actions;
