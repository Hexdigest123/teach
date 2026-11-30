import { createHash, timingSafeEqual } from 'node:crypto';
import type { QueueDepth } from '@teach/db';
import type { Health } from '#lib/server/health.ts';

/** Whether the header is `Bearer <token>` with the configured token. The comparison takes the same time for any input. */
export function bearerMatches(header: string | null, token: string | undefined): boolean {
	if (token === undefined || token === '' || header === null) return false;
	const match = /^Bearer (\S+)$/.exec(header);
	if (match === null) return false;
	const digest = (value: string) => createHash('sha256').update(value).digest();
	return timingSafeEqual(digest(match[1] as string), digest(token));
}

export interface DetailDependencies {
	/** HEALTH_TOKEN; without one the report is off. */
	token: string | undefined;
	authorization: string | null;
	health: () => Promise<Health>;
	queues: (now: Date) => Promise<QueueDepth[]>;
	memory: () => { rss: number; heapUsed: number };
	uptime: () => number;
	now: () => Date;
}

export interface DetailResult {
	status: number;
	body: unknown;
	headers?: Record<string, string>;
}

/**
 * The report behind `GET /health?detail`, for a monitor: the checks of the plain endpoint, the memory
 * of this process, and the queues. It names no person, course or message, and no error text. It is off
 * (404) without a token, and 401 for a request that does not carry it.
 */
export async function detailedHealth(deps: DetailDependencies): Promise<DetailResult> {
	if (deps.token === undefined || deps.token === '') return { status: 404, body: { status: 'off' } };
	if (!bearerMatches(deps.authorization, deps.token)) {
		return {
			status: 401,
			body: { status: 'unauthorized' },
			headers: { 'www-authenticate': 'Bearer realm="health"' }
		};
	}
	const health = await deps.health();
	let queues: QueueDepth[] | 'unavailable';
	try {
		queues = await deps.queues(deps.now());
	} catch {
		queues = 'unavailable';
	}
	const memory = deps.memory();
	return {
		status: health.status === 'ok' ? 200 : 503,
		body: {
			...health,
			uptimeSeconds: Math.floor(deps.uptime()),
			process: { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed },
			queues
		}
	};
}
