import { Redis } from 'ioredis';

/**
 * A client for requests of the web app. It connects with the first command,
 * and a command fails after one reconnection attempt instead of waiting for
 * Redis to come back, so a page never hangs on it.
 */
export function createRedis(url: string): Redis {
	const client = new Redis(url, {
		lazyConnect: true,
		maxRetriesPerRequest: 1,
		connectTimeout: 2_000
	});
	// ioredis reports a lost connection as an 'error' event and reconnects by
	// itself. Commands that fail meanwhile reject where they were issued.
	client.on('error', () => {});
	return client;
}
