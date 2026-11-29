import { z } from 'zod';

function isOrigin(value: string): boolean {
	return URL.canParse(value) && new URL(value).origin === value;
}

/**
 * One schema per environment variable. apps/web declares these to SvelteKit in
 * its src/env.ts; every other process calls parseEnv when it starts.
 *
 * A variable is added here in the milestone that first reads it, together with
 * its line in .env.example.
 */
export const envSchema = {
	// The name is the one the SvelteKit Bun adapter reads, so there is one variable for both.
	ORIGIN: z
		.url({ protocol: /^https?$/ })
		.refine(isOrigin, 'must be an origin such as https://example.org, without a path'),
	DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
	REDIS_URL: z.url({ protocol: /^rediss?$/ })
} as const;

export type EnvKey = keyof typeof envSchema;
export type Env = { [K in EnvKey]: z.output<(typeof envSchema)[K]> };

export const envKeys = Object.keys(envSchema) as EnvKey[];

export interface EnvIssue {
	variable: string;
	message: string;
}

/** Names the variables that are missing or invalid. Never contains their values. */
export class EnvError extends Error {
	readonly issues: readonly EnvIssue[];

	constructor(issues: readonly EnvIssue[]) {
		const lines = issues.map((issue) => `  ${issue.variable}: ${issue.message}`);
		super(`Invalid environment:\n${lines.join('\n')}`);
		this.name = 'EnvError';
		this.issues = issues;
	}
}

/**
 * Validates the value of one variable and returns it. Throws an Error that
 * says what is wrong without naming the variable or repeating the value.
 */
export function parseEnvValue<K extends EnvKey>(key: K, raw: string | undefined): Env[K] {
	if (raw === undefined || raw === '') throw new Error('is not set');
	const result = envSchema[key].safeParse(raw);
	// The first problem is enough to fix a single string value.
	if (!result.success) throw new Error(result.error.issues[0]?.message ?? 'is invalid');
	return result.data;
}

/**
 * Validates the given variables, all of them by default, and returns their
 * values. Throws an EnvError that lists every problem, so a process with an
 * invalid environment does not start.
 */
export function parseEnv<K extends EnvKey = EnvKey>(
	source: Record<string, string | undefined>,
	keys: readonly K[] = envKeys as K[]
): Pick<Env, K> {
	const values: Partial<Record<EnvKey, unknown>> = {};
	const issues: EnvIssue[] = [];

	for (const key of keys) {
		try {
			values[key] = parseEnvValue(key, source[key]);
		} catch (error) {
			issues.push({
				variable: key,
				message: error instanceof Error ? error.message : 'is invalid'
			});
		}
	}

	if (issues.length > 0) throw new EnvError(issues);
	return values as Pick<Env, K>;
}
