import { loadCourseList } from '#lib/server/courses/courses.ts';
import { courseDeps } from '#lib/server/courses/services.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = (event) => loadCourseList(courseDeps(), event);
