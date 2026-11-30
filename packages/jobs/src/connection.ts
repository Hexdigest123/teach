import type { ConnectionOptions } from 'bullmq';

/**
 * The options for BullMQ, from the Redis URL. BullMQ makes its own connections, and its
 * workers need `maxRetriesPerRequest: null` so that a blocking command waits for Redis to
 * come back instead of failing.
 */
export function redisOptionsFromUrl(url: string): ConnectionOptions {
	const parsed = new URL(url);
	const database = parsed.pathname.length > 1 ? Number(parsed.pathname.slice(1)) : 0;
	if (!Number.isInteger(database) || database < 0) throw new Error('REDIS_URL has no database');
	return {
		host: parsed.hostname,
		port: parsed.port === '' ? 6379 : Number(parsed.port),
		username: parsed.username === '' ? undefined : decodeURIComponent(parsed.username),
		password: parsed.password === '' ? undefined : decodeURIComponent(parsed.password),
		db: database,
		tls: parsed.protocol === 'rediss:' ? {} : undefined,
		maxRetriesPerRequest: null
	};
}
