import { getDb, getRedis } from '#lib/server/connections.ts';
import { mayDoInCourse } from '#lib/server/courses/access.ts';
import { serveEvents } from '#lib/server/events/serve.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
	serveEvents(event, {
		redis: getRedis(),
		subscriber: () => getRedis().duplicate(),
		// A member of a course hears its channel: the owner, the editors and the learners alike.
		isCourseMember: async (userId, courseId) =>
			mayDoInCourse(getDb(), userId, courseId, 'view')
	});
