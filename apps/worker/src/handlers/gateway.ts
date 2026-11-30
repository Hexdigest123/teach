import { parseEnv } from '@teach/config';
import type { Db } from '@teach/db';
import { createDbStore, createGateway, Keyring, redisSpendCache, type Gateway } from '@teach/llm';
import { Redis } from 'ioredis';

let shared: { db: Db; gateway: Gateway } | undefined;

/**
 * The gateway of this worker process: provider keys from the database, decrypted with the
 * master key of the environment, spending counted in Redis. Built on first use, because a
 * worker that never calls a model needs neither key nor connection.
 */
export function workerGateway(db: Db): Gateway {
	if (shared?.db === db) return shared.gateway;
	const env = parseEnv(process.env, ['REDIS_URL', 'MASTER_KEY', 'MASTER_KEY_RETIRED']);
	const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: true });
	redis.on('error', () => {});
	const gateway = createGateway({
		store: createDbStore({
			db,
			keyring: Keyring.fromEnv(env),
			cache: redisSpendCache(redis)
		})
	});
	shared = { db, gateway };
	return gateway;
}
