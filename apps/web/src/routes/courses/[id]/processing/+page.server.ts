import { loadProcessing, retryJobAction } from '#lib/server/processing/processing.ts';
import { reviewDeps } from '#lib/server/review/deps.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async (event) => {
	event.depends('app:processing');
	return loadProcessing(reviewDeps(), event, event.params.id);
};

export const actions = {
	retry: (event) => retryJobAction(reviewDeps(), event, event.params.id)
} satisfies Actions;
