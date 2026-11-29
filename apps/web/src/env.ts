import { building } from '$app/env';
import { defineEnvVars } from '@sveltejs/kit/env';
import { parseEnvValue, type Env, type EnvKey } from '@teach/config';

/**
 * Validates one variable with the schema that every process shares. The build
 * runs the app once to analyse it and has no environment to offer, so nothing
 * is checked there. The server checks when it starts, and does not start with
 * an invalid environment.
 */
function shared<K extends EnvKey>(key: K) {
	return (value: string | undefined): Env[K] => {
		if (building) return value as Env[K];
		return parseEnvValue(key, value);
	};
}

export const variables = defineEnvVars({
	ORIGIN: { schema: shared('ORIGIN'), description: "The site's URL, without a path" },
	DATABASE_URL: { schema: shared('DATABASE_URL'), description: 'PostgreSQL connection' },
	REDIS_URL: { schema: shared('REDIS_URL'), description: 'Redis connection' }
});
