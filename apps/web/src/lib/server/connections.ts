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
