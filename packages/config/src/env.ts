import { z } from 'zod';

function isOrigin(value: string): boolean {
	return URL.canParse(value) && new URL(value).origin === value;
}

// Not an RFC 5322 parser: one at sign, no whitespace or angle brackets. Hosts
// without a dot, such as teach@localhost, are valid in development.
const addressPattern = /^[^\s<>@]+@[^\s<>@]+$/;

/**
 * One schema per environment variable. apps/web declares these to SvelteKit in
 * its src/env.ts; every other process calls parseEnv when it starts.
 *
 * A variable is added here in the milestone that first reads it, together with
 * its line in .env.example. A variable is optional when its schema accepts
 * undefined; an empty value then counts as unset.
 */
export const envSchema = {
	// The name is the one the SvelteKit Bun adapter reads, so there is one variable for both.
	// Better Auth takes it as its base URL and passkey origin; BETTER_AUTH_URL is not used.
	ORIGIN: z
		.url({ protocol: /^https?$/ })
		.refine(isOrigin, 'must be an origin such as https://example.org, without a path'),
	DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
	REDIS_URL: z.url({ protocol: /^rediss?$/ }),
	// Signs cookies and, through a derived key, the address hashes in the audit log.
	BETTER_AUTH_SECRET: z.string().min(32),
	SMTP_HOST: z.string().min(1),
	SMTP_PORT: z
		.string()
		.regex(/^\d+$/, 'must be a port number')
		.transform(Number)
		.pipe(z.number().int().min(1).max(65_535)),
	// true for implicit TLS (port 465), false for plain SMTP or STARTTLS.
	SMTP_SECURE: z.enum(['true', 'false']).transform((value) => value === 'true'),
	SMTP_USER: z.string().optional(),
	SMTP_PASS: z.string().optional(),
	// The sender, as a bare address: the mail package refuses a display name.
	MAIL_FROM: z.string().regex(addressPattern, 'must be an address such as teach@example.org'),
	// The address that receives the invitation of the first admin. It signs in with
	// email codes, so it must be one that Better Auth accepts: a dotted host.
	ADMIN_EMAIL: z
		.email()
		.transform((value) => value.toLowerCase())
		.optional(),
	// How many jobs one worker process runs at once. Unset means the worker's own default (4).
	WORKER_CONCURRENCY: z
		.string()
		.regex(/^\d+$/, 'must be a number')
		.transform(Number)
		.pipe(z.number().int().min(1).max(64))
		.optional(),
	// How many days a photo of handwriting is kept after the learner confirmed the reading. Unset
	// means 90 (docs/08). Read by the worker, which runs the removal.
	HANDWRITING_RETENTION_DAYS: z
		.string()
		.regex(/^\d+$/, 'must be a number')
		.transform(Number)
		.pipe(z.number().int().min(1).max(3650))
		.optional(),
	// The key of Mistral (https://api.mistral.ai/v1), the default model provider. Required: every
	// model role has a Mistral default, so this key alone makes the app work.
	MISTRAL_API_KEY: z.string().trim().min(1),
	// Optional. The key of Anthropic (https://api.anthropic.com). Only while it is set can the
	// admin put a role on an Anthropic model.
	ANTHROPIC_API_KEY: z.string().trim().min(1).optional(),
	// How the worker sends its background model calls (ingestion, the task factory, the Lean
	// statements): `batch` through the providers' batch endpoints at half the price, answered
	// within a day; `live` at once. Unset means batch when NODE_ENV is production, live otherwise.
	AI_BACKGROUND_MODE: z.enum(['batch', 'live']).optional(),
	// How many background model calls one worker sends live at once; the rest wait their turn.
	// Unset means the gateway's default (32). Lower it when the provider answers 429 often.
	AI_LIVE_CONCURRENCY: z
		.string()
		.regex(/^\d+$/, 'must be a number')
		.transform(Number)
		.pipe(z.number().int().min(1).max(256))
		.optional(),
	// The code runner and the verifier. Unset means the development address that their clients
	// default to (http://127.0.0.1:8002 and http://localhost:8001).
	RUNNER_URL: z.url({ protocol: /^https?$/ }).optional(),
	VERIFIER_URL: z.url({ protocol: /^https?$/ }).optional(),
	// The Lean service (services/lean); unset means http://127.0.0.1:8003.
	LEAN_URL: z.url({ protocol: /^https?$/ }).optional(),
	// The Python interpreter of a prepared environment of services/parser, which the worker runs
	// to read PDFs. Unset means `uv run --project services/parser`, which needs uv and a writable
	// checkout; the production image sets it to the environment it builds.
	PARSER_PYTHON: z.string().min(1).optional(),
	// Where uploaded files are kept: a directory outside the code and the web root. Without it
	// the server uses data/storage under its working directory.
	STORAGE_DIR: z.string().min(1).optional(),
	// Opens the detailed health report of the web app (`GET /health?detail`) to a monitor that sends it as a
	// bearer token. Unset: the report is off and answers 404. Generate one with `openssl rand -base64 32`.
	HEALTH_TOKEN: z.string().min(32).optional()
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
 * Validates the value of one variable and returns it, or undefined for an
 * optional variable that is not set. Throws an Error that says what is wrong
 * without naming the variable or repeating the value.
 */
export function parseEnvValue<K extends EnvKey>(key: K, raw: string | undefined): Env[K] {
	if (raw === undefined || raw === '') {
		if (envSchema[key].safeParse(undefined).success) return undefined as Env[K];
		throw new Error('is not set');
	}
	const result = envSchema[key].safeParse(raw);
	// The first problem is enough to fix a single string value.
	if (!result.success) throw new Error(result.error.issues[0]?.message ?? 'is invalid');
	// TypeScript cannot relate the output of the schema picked by `key` to Env[K].
	return result.data as Env[K];
}

/** The delivery of background model calls: AI_BACKGROUND_MODE, or batch in production and live elsewhere. */
export function aiBackgroundMode(
	mode: 'batch' | 'live' | undefined,
	nodeEnv: string | undefined
): 'batch' | 'live' {
	return mode ?? (nodeEnv === 'production' ? 'batch' : 'live');
}

/**
 * The start of the secret that .env.example shows, which is for local development only. It
 * is published with the code, so whoever has the code can sign a cookie with it.
 */
export const publishedSecret = 'fake-secret-for-local-development-only';

/**
 * What is wrong with the secret for the site at this origin, if anything: on https, where
 * real people sign in, the secret of .env.example, or any that contains it, is refused. On
 * http, in development, tests and CI, it is allowed. The issue names the variable and never
 * holds its value.
 */
export function secretIssue(
	origin: string | undefined,
	secret: string | undefined
): EnvIssue | undefined {
	if (origin === undefined || secret === undefined) return undefined;
	if (!origin.startsWith('https://')) return undefined;
	if (!secret.toLowerCase().includes(publishedSecret)) return undefined;
	return {
		variable: 'BETTER_AUTH_SECRET',
		message:
			'is the placeholder of .env.example, which is published; generate one with `openssl rand -base64 48`'
	};
}

/** Throws an EnvError, for a process that does not read all the variables, if the secret is refused. */
export function assertSecretIsOwn(origin: string | undefined, secret: string | undefined): void {
	const issue = secretIssue(origin, secret);
	if (issue !== undefined) throw new EnvError([issue]);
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

	// A secret that is valid by itself can still be refused for this site.
	if (issues.length === 0) {
		const issue = secretIssue(
			values.ORIGIN as string | undefined,
			values.BETTER_AUTH_SECRET as string | undefined
		);
		if (issue !== undefined) issues.push(issue);
	}

	if (issues.length > 0) throw new EnvError(issues);
	return values as Pick<Env, K>;
}
