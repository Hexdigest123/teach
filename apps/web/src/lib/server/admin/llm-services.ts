import { MASTER_KEY, MASTER_KEY_RETIRED, REDIS_URL } from '$app/env/private';
import { jobDefinitions } from '@teach/jobs';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import {
	createDbStore,
	createGateway,
	createModelsDevSource,
	Keyring,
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

/** The master keys of the environment. Throws a KeyringError when MASTER_KEY is not set. */
export const getKeyring = (): Keyring => Keyring.fromEnv({ MASTER_KEY, MASTER_KEY_RETIRED });

/** The dependencies of the model and job screens. Every service is made when it is first used. */
export function llmAdminDeps(): LlmAdminDeps {
	return {
		db: getDb(),
		keyring: getKeyring,
		gateway: () => {
			gateway ??= createGateway({
				store: createDbStore({
					db: getDb(),
					keyring: getKeyring(),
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
