import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from '@teach/config';
import { e2eDatabaseFor } from '@teach/db/e2e';

/**
 * The logical database of Redis that the browser tests use, in the server and in the
 * workers. Databases 9 to 11 belong to the unit tests and to the test that empties
 * Redis (10); the development stack keeps to database 0.
 */
export const e2eRedisDatabase = 12;

const rootEnv = path.resolve(import.meta.dirname, '../../../.env');

export interface E2eEnvironment {
	port: number;
	/** The database of the run: it is created before the server starts and dropped after it stopped. */
	databaseUrl: string;
	databaseName: string;
	/** The development database it is named after; what the tests must leave as it is. */
	developmentDatabaseUrl: string;
	redisUrl: string;
	/** The development stack's Redis database, which the tests must not touch. */
	developmentRedisUrl: string;
	keep: boolean;
}

/**
 * Points this process, and every process it starts, at the database and the Redis
 * database of the browser tests: DATABASE_URL and REDIS_URL are replaced in
 * `process.env`. Playwright loads the configuration in the runner and again in each
 * worker, and the workers inherit the environment of the runner, so calling this twice
 * gives the same result.
 */
export function useE2eEnvironment(port = Number(process.env.E2E_PORT ?? 4173)): E2eEnvironment {
	// Variables that are already set win, as in CI.
	if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
	const { DATABASE_URL, REDIS_URL } = parseEnv(process.env, ['DATABASE_URL', 'REDIS_URL']);

	const database = e2eDatabaseFor(DATABASE_URL, port);
	const redis = new URL(REDIS_URL);
	redis.pathname = `/${e2eRedisDatabase}`;
	const development = new URL(REDIS_URL);
	development.pathname = '/0';

	process.env.DATABASE_URL = database.url;
	process.env.REDIS_URL = redis.href;
	return {
		port,
		databaseUrl: database.url,
		databaseName: database.name,
		developmentDatabaseUrl: database.baseUrl,
		redisUrl: redis.href,
		developmentRedisUrl: development.href,
		keep: process.env.E2E_KEEP_DB === '1'
	};
}

/**
 * Where the verifier and the runner of a browser test run listen: ports of their own, derived
 * from the port of the run, so that two checkouts testing at once do not share them and the
 * ones of the development stack (8001 and 8002) stay out of it. The spec that needs them starts
 * them; the web server only needs to know where they are.
 */
export function e2eServiceUrls(port: number): { verifier: string; runner: string } {
	return { verifier: `http://127.0.0.1:${port + 4000}`, runner: `http://127.0.0.1:${port + 4100}` };
}
