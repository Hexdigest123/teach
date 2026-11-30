import { getRedis } from '#lib/server/connections.ts';
import { serveEvents } from '#lib/server/events/serve.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = (event) =>
	serveEvents(event, {
		redis: getRedis(),
		subscriber: () => getRedis().duplicate(),
		// Courses and their members arrive in M4; until then nobody hears a course channel.
		isCourseMember: () => Promise.resolve(false)
	});
