import { aiBackgroundMode, parseEnv } from '@teach/config';
import type { Db } from '@teach/db';
import {
	createDbRequestStore,
	createDbStore,
	createGateway,
	providerKeysFromEnv,
	redisSpendCache,
	type Gateway,
	type GatewayStore
} from '@teach/llm';
import { Redis } from 'ioredis';
import { jsonLogger } from '../log';

interface Shared {
	db: Db;
	store: GatewayStore;
	live?: Gateway;
	background?: Gateway;
}

let shared: Shared | undefined;

/**
 * The store of this worker process: provider keys from the environment, spending counted in
 * Redis. Made on first use, because a worker that never calls a model needs no connection.
 */
function open(db: Db): Shared {
	if (shared?.db === db) return shared;
	const env = parseEnv(process.env, ['REDIS_URL', 'MISTRAL_API_KEY', 'ANTHROPIC_API_KEY']);
	const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2, lazyConnect: true });
	redis.on('error', () => {});
	shared = {
		db,
		store: createDbStore({ db, keys: providerKeysFromEnv(env), cache: redisSpendCache(redis) })
	};
	return shared;
}

/**
 * The gateway for the jobs a learner waits on: the explanation of an attempt, the assessment of
 * a proof, the Lean check of an attempt, handwriting. Every call is live.
 */
export function workerGateway(db: Db): Gateway {
	const state = open(db);
	state.live ??= createGateway({ store: state.store });
	return state.live;
}

/** How this worker sends background calls: AI_BACKGROUND_MODE, or batch in production only. */
export function backgroundModeFromEnvironment(): 'batch' | 'live' {
	const { AI_BACKGROUND_MODE } = parseEnv(process.env, ['AI_BACKGROUND_MODE']);
	return aiBackgroundMode(AI_BACKGROUND_MODE, process.env.NODE_ENV);
}

/**
 * The gateway for background work nobody waits on: ingestion, the task factory, the Lean
 * statements of templates. Its requests are stored by their hash, so that a job that runs again
 * reuses every answer it got before; in batch mode they go through the providers' batch
 * endpoints at half the price.
 */
export function backgroundGateway(db: Db): Gateway {
	const state = open(db);
	state.background ??= createGateway({
		store: state.store,
		background: {
			mode: backgroundModeFromEnvironment(),
			liveConcurrency: parseEnv(process.env, ['AI_LIVE_CONCURRENCY']).AI_LIVE_CONCURRENCY,
			requests: createDbRequestStore(db),
			transport: {
				onError: (event, error) =>
					jsonLogger.error(event, {
						error: error instanceof Error ? error.name : 'unknown',
						code: (error as { code?: unknown } | undefined)?.code?.toString()
					})
			}
		}
	});
	return state.background;
}

/**
 * Lets every job that waits on a batch go, for a worker that stops: the batches go on at the
 * provider, and the jobs, run again after the restart, find them through the stored requests.
 */
export function interruptBackgroundWaits(): void {
	shared?.background?.interrupt();
}
