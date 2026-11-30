import { reviewDeps } from '#lib/server/lean/deps.ts';
import {
	authorAgainAction,
	decideStatementAction,
	loadStatementReview
} from '#lib/server/lean/review.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadStatementReview(reviewDeps(), event, event.params.id);

export const actions = {
	decide: (event) => decideStatementAction(reviewDeps(), event, event.params.id),
	again: (event) => authorAgainAction(reviewDeps(), event, event.params.id)
} satisfies Actions;
