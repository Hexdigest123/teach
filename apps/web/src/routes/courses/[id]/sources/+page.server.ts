import {
	classifySourceAction,
	loadSources,
	removeSourceAction,
	uploadSourcesAction
} from '#lib/server/courses/sources.ts';
import { sourceDeps } from '#lib/server/courses/services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadSources(sourceDeps(), event, event.params.id);

export const actions = {
	upload: (event) => uploadSourcesAction(sourceDeps(), event, event.params.id),
	classify: (event) => classifySourceAction(sourceDeps(), event, event.params.id),
	remove: (event) => removeSourceAction(sourceDeps(), event, event.params.id)
} satisfies Actions;
