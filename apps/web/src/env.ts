import { building } from '$app/env';
import { defineEnvVars } from '@sveltejs/kit/env';
import { parseEnvValue, type Env, type EnvKey } from '@teach/config';

/**
 * Validates one variable with the schema that every process shares. The build
 * runs the app once to analyse it and has no environment to offer, so nothing
 * is checked there. The server checks when it starts, and does not start with
 * an invalid environment. An optional variable that is not set yields undefined.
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
	REDIS_URL: { schema: shared('REDIS_URL'), description: 'Redis connection' },
	BETTER_AUTH_SECRET: {
		schema: shared('BETTER_AUTH_SECRET'),
		description: 'Signs cookies and keys the audit log hashes of IP addresses'
	},
	SMTP_HOST: { schema: shared('SMTP_HOST'), description: 'Mail server host' },
	SMTP_PORT: { schema: shared('SMTP_PORT'), description: 'Mail server port' },
	SMTP_SECURE: {
		schema: shared('SMTP_SECURE'),
		description: 'Whether the mail connection uses implicit TLS'
	},
	SMTP_USER: { schema: shared('SMTP_USER'), description: 'Mail server login, if it needs one' },
	SMTP_PASS: { schema: shared('SMTP_PASS'), description: 'Mail server password, if it needs one' },
	MAIL_FROM: { schema: shared('MAIL_FROM'), description: 'Sender of every message' },
	ADMIN_EMAIL: {
		schema: shared('ADMIN_EMAIL'),
		description: 'Address invited as the first admin when no admin exists'
	},
	MISTRAL_API_KEY: {
		schema: shared('MISTRAL_API_KEY'),
		description: 'API key of Mistral, the default model provider; required'
	},
	ANTHROPIC_API_KEY: {
		schema: shared('ANTHROPIC_API_KEY'),
		description: 'API key of Anthropic; optional, enables its models for the roles'
	},
	AI_BACKGROUND_MODE: {
		schema: shared('AI_BACKGROUND_MODE'),
		description:
			'How the worker sends background model calls, batch or live; shown on the admin screen'
	},
	AI_LIVE_CONCURRENCY: {
		schema: shared('AI_LIVE_CONCURRENCY'),
		description: 'Background model calls one worker sends live at once; read by the worker only'
	},
	WORKER_CONCURRENCY: {
		schema: shared('WORKER_CONCURRENCY'),
		description: 'Jobs one worker process runs at once; read by the worker only'
	},
	RUNNER_URL: { schema: shared('RUNNER_URL'), description: 'Address of the code runner' },
	VERIFIER_URL: { schema: shared('VERIFIER_URL'), description: 'Address of the verifier' },
	STORAGE_DIR: {
		schema: shared('STORAGE_DIR'),
		description: 'The directory where uploaded files are kept'
	},
	HEALTH_TOKEN: {
		schema: shared('HEALTH_TOKEN'),
		description: 'Bearer token for the detailed health report; the report is off without it'
	}
});
