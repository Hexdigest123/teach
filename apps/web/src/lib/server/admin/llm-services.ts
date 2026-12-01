import {
	AI_BACKGROUND_MODE,
	ANTHROPIC_API_KEY,
	MISTRAL_API_KEY,
	REDIS_URL
} from '$app/env/private';
import { aiBackgroundMode } from '@teach/config';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import {
	createDbStore,
	createGateway,
	createModelsDevSource,
	providerKeysFromEnv,
	MODELS_DEV_CACHE_KEY,
	redisSpendCache,
	type DiscoveryServices,
	type Gateway,
	type ModelsDevCache
} from '@teach/llm';
import { actorFromEvent, getAuthServices } from '../auth/index.ts';
import { getDb, getRedis } from '../connections.ts';
import type { LlmAdminDeps } from './llm-shared.ts';

let gateway: Gateway | undefined;
let jobs: JobSystem | undefined;
let discovery: DiscoveryServices | undefined;

/** The catalogue of models.dev is cached in Redis for a day, as one compact entry. */
const modelsDevCache = (): ModelsDevCache => ({
	get: () => getRedis().get(MODELS_DEV_CACHE_KEY),
	set: async (value, ttlSeconds) => {
		await getRedis().set(MODELS_DEV_CACHE_KEY, value, 'EX', ttlSeconds);
	}
});

/** The provider keys of the environment, checked when the server started. */
export const providerKeys = () => providerKeysFromEnv({ MISTRAL_API_KEY, ANTHROPIC_API_KEY });

/** The dependencies of the model and job screens. Every service is made when it is first used. */
export function llmAdminDeps(): LlmAdminDeps {
	return {
		db: getDb(),
		keys: providerKeys,
		backgroundMode: () => aiBackgroundMode(AI_BACKGROUND_MODE, process.env.NODE_ENV),
		gateway: () => {
			gateway ??= createGateway({
				store: createDbStore({
					db: getDb(),
					keys: providerKeys(),
					cache: redisSpendCache(getRedis())
				})
			});
			return gateway;
		},
		discovery: () => {
			discovery ??= { modelsDev: createModelsDevSource({ cache: modelsDevCache() }) };
			return discovery;
		},
		jobs: () => {
			jobs ??= createJobSystem({
				db: getDb(),
				redisUrl: REDIS_URL,
				definitions: jobDefinitions
			});
			return jobs;
		},
		stepUp: { require: (event) => getAuthServices().stepUp.require(event) },
		actorOf: (event) => actorFromEvent(event)
	};
}
