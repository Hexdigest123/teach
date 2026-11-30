import { loadFlag, reinstateItemAction, resolveFlagAction } from '#lib/server/flags/review.ts';
import { flagDeps } from '#lib/server/flags/services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) =>
	loadFlag(flagDeps(), event, event.params.id, event.params.flagId);

export const actions = {
	accept: (event) =>
		resolveFlagAction(flagDeps(), event, event.params.id, event.params.flagId, 'accept'),
	dismiss: (event) =>
		resolveFlagAction(flagDeps(), event, event.params.id, event.params.flagId, 'dismiss'),
	reinstate: (event) => reinstateItemAction(flagDeps(), event, event.params.id)
} satisfies Actions;
