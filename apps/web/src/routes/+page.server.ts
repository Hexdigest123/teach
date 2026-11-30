import { loadCourseList } from '#lib/server/courses/courses.ts';
import { courseDeps } from '#lib/server/courses/services.ts';
import type { PageServerLoad } from './$types';

// The courses of the signed-in person, for the cards on the Today screen.
export const load: PageServerLoad = (event) => loadCourseList(courseDeps(), event);
