import { DATABASE_URL, REDIS_URL } from '$app/env/private';
import { createDb, type Db, type DbHandle } from '@teach/db';
import type { Redis } from 'ioredis';
import { createRedis } from './redis.ts';

// Both are created on first use, not when this module loads: the build imports
// server modules without an environment, and a test may never need them.
let database: DbHandle | undefined;
let redis: Redis | undefined;

export function getDb(): Db {
	database ??= createDb(DATABASE_URL);
	return database.db;
}

export function getRedis(): Redis {
	redis ??= createRedis(REDIS_URL);
	return redis;
}

/**
 * Closes whatever was opened. An open pool or a client that keeps trying to
 * reconnect would keep the process alive after the server has stopped.
 */
export async function closeConnections(): Promise<void> {
	const open = database;
	database = undefined;
	redis?.disconnect();
	redis = undefined;
	await open?.close();
}
