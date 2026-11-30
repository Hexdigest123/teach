import {
	archiveCourseAction,
	loadOverview,
	updateCourseAction
} from '#lib/server/courses/courses.ts';
import { courseDeps } from '#lib/server/courses/services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadOverview(courseDeps(), event, event.params.id);

export const actions = {
	update: (event) => updateCourseAction(courseDeps(), event, event.params.id),
	archive: (event) => archiveCourseAction(courseDeps(), event, event.params.id)
} satisfies Actions;
