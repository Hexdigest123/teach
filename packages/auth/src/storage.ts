import { redisStorage } from '@better-auth/redis-storage';
import type { Redis } from 'ioredis';

const DAY = 24 * 60 * 60;

/** The prefix of every key that Better Auth and the limiters of the app keep in Redis. */
export const authKeyPrefix = 'auth:';

/**
 * How Better Auth treats a session, in seconds: it lives thirty days and its expiry is
 * renewed when it is used after a day of not being used. Everything that starts Better Auth
 * on the session storage takes these, because the time that a revoked session stays on record
 * is derived from the lifetime.
 */
export const sessionSettings = { expiresIn: 30 * DAY, updateAge: DAY };

/** Sessions and the counters of Better Auth's own limiter live here, in the keys under `keyPrefix`. */
export function createAuthStorage(redis: Redis, keyPrefix: string = authKeyPrefix) {
	return redisStorage({ client: redis, keyPrefix });
}
