import { createCourseAction, loadNewCourse } from '#lib/server/courses/courses.ts';
import { courseDeps } from '#lib/server/courses/services.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadNewCourse(event);

export const actions = {
	default: (event) => createCourseAction(courseDeps(), event)
} satisfies Actions;
