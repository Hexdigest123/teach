import { HEALTH_TOKEN } from '$app/env/private';
import { json } from '@sveltejs/kit';
import { ping, queueDepth } from '@teach/db';
import { getDb, getRedis } from '#lib/server/connections.ts';
import { checkHealth } from '#lib/server/health.ts';
import { detailedHealth } from './detail.ts';
import type { RequestHandler } from './$types';

function logFailure(check: string, reason: string): void {
	console.error(JSON.stringify({ level: 'error', event: 'health_check_failed', check, reason }));
}

const run = () =>
	checkHealth(
		{
			database: () => ping(getDb()),
			redis: () => getRedis().ping()
		},
		{ onFailure: logFailure }
	);

/**
 * 200 when the database and Redis answer, 503 otherwise. The body names each
 * dependency with "ok" or "fail" and nothing else; reasons go to the log.
 *
 * With `?detail` and the bearer token HEALTH_TOKEN it adds the queues and the memory of the
 * process, for the monitoring. Without a token configured that is 404, with a wrong one 401.
 */
export const GET: RequestHandler = async ({ request, url }) => {
	if (url.searchParams.has('detail')) {
		const result = await detailedHealth({
			token: HEALTH_TOKEN,
			authorization: request.headers.get('authorization'),
			health: run,
			queues: (now) => queueDepth(getDb(), now),
			memory: () => process.memoryUsage(),
			uptime: () => process.uptime(),
			now: () => new Date()
		});
		return json(result.body, {
			status: result.status,
			headers: { 'cache-control': 'no-store', ...result.headers }
		});
	}

	const health = await run();

	return json(health, {
		status: health.status === 'ok' ? 200 : 503,
		headers: { 'cache-control': 'no-store' }
	});
};
