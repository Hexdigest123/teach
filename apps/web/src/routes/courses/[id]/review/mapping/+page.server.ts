import {
	loadMappingReview,
	remapAction,
	setPrimarySkillAction
} from '#lib/server/review/mapping.ts';
import { reviewDeps } from '#lib/server/review/deps.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadMappingReview(reviewDeps(), event, event.params.id);

export const actions = {
	primary: (event) => setPrimarySkillAction(reviewDeps(), event, event.params.id),
	remap: (event) => remapAction(reviewDeps(), event, event.params.id)
} satisfies Actions;
