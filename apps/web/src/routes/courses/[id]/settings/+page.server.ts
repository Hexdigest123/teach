import {
	archiveCourseAction,
	loadCourseDetails,
	updateCourseAction
} from '#lib/server/courses/courses.ts';
import { reingestCourseAction } from '#lib/server/courses/reingest.ts';
import { courseDeps, reingestDeps } from '#lib/server/courses/services.ts';
import { loadSettings, saveSettingsAction } from '#lib/server/progress/settings.ts';
import { progressDeps } from '#lib/server/progress/services.ts';
import type { Actions, PageServerLoad } from './$types';

// The study settings of the person and, for the owner, the details of the course and its archive.
export const load: PageServerLoad = async (event) => {
	const [settings, details] = await Promise.all([
		loadSettings(progressDeps(), event, event.params.id),
		loadCourseDetails(courseDeps(), event, event.params.id)
	]);
	return { ...settings, details };
};

export const actions = {
	save: (event) => saveSettingsAction(progressDeps(), event, event.params.id),
	update: (event) => updateCourseAction(courseDeps(), event, event.params.id),
	archive: (event) => archiveCourseAction(courseDeps(), event, event.params.id),
	reingest: (event) => reingestCourseAction(reingestDeps(), event, event.params.id)
} satisfies Actions;
