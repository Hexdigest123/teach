import { json } from '@sveltejs/kit';
import { ping } from '@teach/db';
import { getDb, getRedis } from '#lib/server/connections.ts';
import { checkHealth } from '#lib/server/health.ts';
import type { RequestHandler } from './$types';

function logFailure(check: string, reason: string): void {
	console.error(JSON.stringify({ level: 'error', event: 'health_check_failed', check, reason }));
}

/**
 * 200 when the database and Redis answer, 503 otherwise. The body names each
 * dependency with "ok" or "fail" and nothing else; reasons go to the log.
 */
export const GET: RequestHandler = async () => {
	const health = await checkHealth(
		{
			database: () => ping(getDb()),
			redis: () => getRedis().ping()
		},
		{ onFailure: logFailure }
	);

	return json(health, {
		status: health.status === 'ok' ? 200 : 503,
		headers: { 'cache-control': 'no-store' }
	});
};
