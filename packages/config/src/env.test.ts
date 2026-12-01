import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
	EnvError,
	aiBackgroundMode,
	assertSecretIsOwn,
	envKeys,
	parseEnv,
	publishedSecret,
	secretIssue
} from './env';

const valid = {
	ORIGIN: 'https://teach.example.org',
	DATABASE_URL: 'postgres://app:hunter2@db.internal:5432/teach',
	REDIS_URL: 'redis://cache.internal:6379',
	BETTER_AUTH_SECRET: 'fake-secret-for-config-tests-0123456789abcdef',
	SMTP_HOST: 'smtp.example.org',
	SMTP_PORT: '465',
	SMTP_SECURE: 'true',
	SMTP_USER: 'mailer',
	SMTP_PASS: 'correct-horse-battery-staple',
	MAIL_FROM: 'teach@example.org',
	ADMIN_EMAIL: 'admin@example.org',
	MISTRAL_API_KEY: 'mk-config-tests-0123456789'
};

/** The variables that may stay unset. */
const optional = [
	'SMTP_USER',
	'SMTP_PASS',
	'ADMIN_EMAIL',
	'WORKER_CONCURRENCY',
	'ANTHROPIC_API_KEY',
	'RUNNER_URL',
	'VERIFIER_URL',
	'LEAN_URL',
	'PARSER_PYTHON',
	'STORAGE_DIR',
	'HANDWRITING_RETENTION_DAYS',
	'HEALTH_TOKEN',
	'AI_BACKGROUND_MODE',
	'AI_LIVE_CONCURRENCY'
];
const required = Object.fromEntries(
	Object.entries(valid).filter(([key]) => !optional.includes(key))
);

/** What parseEnv returns for `valid`: numbers and booleans instead of strings. */
const parsed = { ...valid, SMTP_PORT: 465, SMTP_SECURE: true };

function parseDotenv(text: string): Record<string, string> {
	const entries = text
		.split('\n')
		.map((line) => line.trim())
		.filter((line) => line !== '' && !line.startsWith('#'))
		.map((line) => {
			const separator = line.indexOf('=');
			return [line.slice(0, separator), line.slice(separator + 1)] as const;
		});
	return Object.fromEntries(entries);
}

function catchEnvError(run: () => unknown): EnvError {
	try {
		run();
	} catch (error) {
		if (error instanceof EnvError) return error;
		throw error;
	}
	throw new Error('expected an EnvError');
}

describe('parseEnv', () => {
	it('returns the validated values', () => {
		expect(parseEnv(valid)).toEqual(parsed);
	});

	it('ignores variables that are not in the schema', () => {
		expect(parseEnv({ ...valid, HOME: '/root' })).toEqual(parsed);
	});

	it('reports every missing or empty required variable by name', () => {
		const error = catchEnvError(() => parseEnv({ REDIS_URL: '' }));
		expect(error.issues.map((issue) => issue.variable)).toEqual(
			envKeys.filter((key) => !optional.includes(key))
		);
		expect(error.message).toContain('DATABASE_URL: is not set');
	});

	it('leaves optional variables out when they are unset or empty', () => {
		expect(parseEnv(required)).toEqual({
			...parsed,
			SMTP_USER: undefined,
			SMTP_PASS: undefined,
			ADMIN_EMAIL: undefined,
			WORKER_CONCURRENCY: undefined
		});
		const empty = parseEnv({ ...required, SMTP_USER: '', SMTP_PASS: '', ADMIN_EMAIL: '' });
		expect(empty.SMTP_USER).toBeUndefined();
		expect(empty.SMTP_PASS).toBeUndefined();
		expect(empty.ADMIN_EMAIL).toBeUndefined();
	});

	it('still validates an optional variable that is set', () => {
		const error = catchEnvError(() => parseEnv({ ...valid, ADMIN_EMAIL: 'not an address' }));
		expect(error.issues.map((issue) => issue.variable)).toEqual(['ADMIN_EMAIL']);
	});

	it('turns the port and the secure flag into a number and a boolean', () => {
		const env = parseEnv({ ...valid, SMTP_PORT: '1025', SMTP_SECURE: 'false' });
		expect(env.SMTP_PORT).toBe(1025);
		expect(env.SMTP_SECURE).toBe(false);
	});

	it.each([
		['SMTP_PORT', '0'],
		['SMTP_PORT', '65536'],
		['SMTP_PORT', '25abc'],
		['SMTP_PORT', '-1'],
		['SMTP_SECURE', 'yes'],
		['SMTP_SECURE', 'TRUE'],
		['SMTP_HOST', ''],
		['MAIL_FROM', 'teach'],
		['MAIL_FROM', 'Teach <teach@example.org>'],
		['MAIL_FROM', 'teach@example.org\r\nBcc: someone@example.org'],
		['MAIL_FROM', 'a@b@c'],
		['ADMIN_EMAIL', 'admin@'],
		['ADMIN_EMAIL', 'admin@localhost'],
		['RUNNER_URL', 'ftp://runner:8002'],
		['RUNNER_URL', 'runner:8002'],
		['VERIFIER_URL', 'verifier'],
		['VERIFIER_URL', 'file:///tmp/verifier']
	])('rejects %s=%j', (variable, value) => {
		const error = catchEnvError(() => parseEnv({ ...valid, [variable]: value }));
		expect(error.issues.map((issue) => issue.variable)).toEqual([variable]);
	});

	it('accepts the addresses of the runner and the verifier, or leaves them unset', () => {
		const env = parseEnv({
			...valid,
			RUNNER_URL: 'http://runner.internal:8002',
			VERIFIER_URL: 'http://verifier.internal:8001'
		});
		expect(env.RUNNER_URL).toBe('http://runner.internal:8002');
		expect(env.VERIFIER_URL).toBe('http://verifier.internal:8001');
		expect(parseEnv({ ...valid, VERIFIER_URL: '' }).VERIFIER_URL).toBeUndefined();
	});

	it('accepts a sender on a host without a dot, as in development', () => {
		expect(parseEnv({ ...valid, MAIL_FROM: 'teach@localhost' }).MAIL_FROM).toBe('teach@localhost');
	});

	it('writes the admin address in lower case', () => {
		expect(parseEnv({ ...valid, ADMIN_EMAIL: 'Admin@Example.ORG' }).ADMIN_EMAIL).toBe(
			'admin@example.org'
		);
	});

	it('rejects a secret shorter than 32 characters without printing it', () => {
		const short = 'short-secret-0123456789';
		const error = catchEnvError(() => parseEnv({ ...valid, BETTER_AUTH_SECRET: short }));
		expect(error.issues.map((issue) => issue.variable)).toEqual(['BETTER_AUTH_SECRET']);
		expect(error.message).not.toContain(short);
	});

	it('never puts a value into the error', () => {
		const error = catchEnvError(() =>
			parseEnv({ ...valid, DATABASE_URL: 'mysql://app:hunter2@db.internal/teach' })
		);
		expect(error.issues).toHaveLength(1);
		expect(error.issues[0]?.variable).toBe('DATABASE_URL');
		expect(error.message).not.toContain('hunter2');
		expect(JSON.stringify(error.issues)).not.toContain('hunter2');
	});

	it.each([
		['a path', 'https://teach.example.org/app'],
		['a trailing slash', 'https://teach.example.org/'],
		['another scheme', 'ftp://teach.example.org'],
		['no scheme', 'teach.example.org']
	])('rejects an ORIGIN with %s', (_, origin) => {
		const error = catchEnvError(() => parseEnv({ ...valid, ORIGIN: origin }));
		expect(error.issues.map((issue) => issue.variable)).toEqual(['ORIGIN']);
	});

	it('accepts an origin with a port, and both PostgreSQL and TLS Redis schemes', () => {
		const env = {
			ORIGIN: 'http://localhost:5173',
			DATABASE_URL: 'postgresql://app@localhost/teach',
			REDIS_URL: 'rediss://cache.internal:6380'
		};
		expect(parseEnv({ ...valid, ...env })).toMatchObject(env);
	});

	it('validates only the requested variables', () => {
		const env = parseEnv({ DATABASE_URL: valid.DATABASE_URL }, ['DATABASE_URL']);
		expect(env).toEqual({ DATABASE_URL: valid.DATABASE_URL });
	});
});

describe('.env.example', () => {
	const example = parseDotenv(
		readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8')
	);

	it('lists exactly the variables of the schema', () => {
		expect(Object.keys(example).sort()).toEqual([...envKeys].sort());
	});

	it('is a valid environment once the Mistral key is filled in, and not before', () => {
		expect(() => parseEnv({ ...example, MISTRAL_API_KEY: 'mk-0123456789' })).not.toThrow();
		const error = catchEnvError(() => parseEnv(example));
		expect(error.issues.map((issue) => issue.variable)).toEqual(['MISTRAL_API_KEY']);
	});
});

describe('the provider keys', () => {
	it('require the Mistral key and leave the Anthropic key optional', () => {
		const { MISTRAL_API_KEY: _mistral, ...withoutMistral } = valid;
		void _mistral;
		const error = catchEnvError(() => parseEnv(withoutMistral));
		expect(error.issues.map((issue) => issue.variable)).toEqual(['MISTRAL_API_KEY']);
		expect(parseEnv(valid).ANTHROPIC_API_KEY).toBeUndefined();
		expect(parseEnv({ ...valid, ANTHROPIC_API_KEY: '' }).ANTHROPIC_API_KEY).toBeUndefined();
		expect(parseEnv({ ...valid, ANTHROPIC_API_KEY: 'ak-0123' }).ANTHROPIC_API_KEY).toBe('ak-0123');
	});

	it('refuse a key of blanks without repeating it', () => {
		const error = catchEnvError(() => parseEnv({ ...valid, MISTRAL_API_KEY: '   ' }));
		expect(error.issues.map((issue) => issue.variable)).toEqual(['MISTRAL_API_KEY']);
	});
});

describe('the secret of .env.example', () => {
	const example: Record<string, string> = {
		...parseDotenv(readFileSync(new URL('../../../.env.example', import.meta.url), 'utf8')),
		MISTRAL_API_KEY: 'mk-0123456789'
	};
	const placeholder = example.BETTER_AUTH_SECRET ?? '';

	it('is what the check looks for, so changing the file means changing the check', () => {
		expect(placeholder).toContain(publishedSecret);
		expect(placeholder.length).toBeGreaterThanOrEqual(32);
	});

	it('is refused on https, by parseEnv, and the error names the variable and not the value', () => {
		const error = catchEnvError(() =>
			parseEnv({ ...example, ORIGIN: 'https://teach.example.org' })
		);
		expect(error.issues.map((issue) => issue.variable)).toEqual(['BETTER_AUTH_SECRET']);
		expect(error.message).toContain('BETTER_AUTH_SECRET');
		expect(error.message).not.toContain(placeholder);
		expect(error.message).not.toContain(publishedSecret);
		expect(JSON.stringify(error.issues)).not.toContain('fake-secret');
	});

	it.each([
		['the placeholder as it is', placeholder],
		['the placeholder with something before and after it', `x${placeholder}y-and-more-0123456789`],
		['the placeholder in capitals', placeholder.toUpperCase()],
		['the start of it, with another end', `${publishedSecret}-another-ending-0123456789`]
	])('is refused on https when the secret is %s', (_, secret) => {
		const error = catchEnvError(() =>
			parseEnv({ ...valid, ORIGIN: 'https://teach.example.org', BETTER_AUTH_SECRET: secret })
		);
		expect(error.issues.map((issue) => issue.variable)).toEqual(['BETTER_AUTH_SECRET']);
		expect(error.message).not.toContain(secret);
	});

	it('is allowed on http, in development, in tests and in CI', () => {
		for (const origin of ['http://localhost:5173', 'http://localhost:4190', 'http://teach.test']) {
			expect(() => parseEnv({ ...example, ORIGIN: origin })).not.toThrow();
		}
	});

	it('does not stop a secret of its own on https', () => {
		expect(() => parseEnv(valid)).not.toThrow();
		expect(
			secretIssue('https://teach.example.org', 'k3J9xQ2mZ8vL0pW5nB7tR4yC6uH1gD3fA9sE2jM8qX5oV')
		).toBe(undefined);
	});

	it('is checked by a process that reads only the two variables, and by none that reads one of them', () => {
		expect(() =>
			parseEnv({ ...example, ORIGIN: 'https://teach.example.org' }, [
				'ORIGIN',
				'BETTER_AUTH_SECRET'
			])
		).toThrow(EnvError);
		// With no origin there is nothing to say about the secret.
		expect(() => parseEnv(example, ['BETTER_AUTH_SECRET'])).not.toThrow();
		expect(secretIssue(undefined, placeholder)).toBeUndefined();
		expect(secretIssue('https://teach.example.org', undefined)).toBeUndefined();
	});

	it('is refused by assertSecretIsOwn for a process that has the two values and no environment', () => {
		expect(() => assertSecretIsOwn('https://teach.example.org', placeholder)).toThrow(EnvError);
		expect(() => assertSecretIsOwn('http://localhost:5173', placeholder)).not.toThrow();
		try {
			assertSecretIsOwn('https://teach.example.org', placeholder);
		} catch (error) {
			expect((error as EnvError).message).not.toContain('fake-secret');
		}
	});
});

describe('the delivery of background model calls', () => {
	it('is batch in production and live elsewhere, unless AI_BACKGROUND_MODE says otherwise', () => {
		expect(aiBackgroundMode(undefined, 'production')).toBe('batch');
		expect(aiBackgroundMode(undefined, 'development')).toBe('live');
		expect(aiBackgroundMode(undefined, undefined)).toBe('live');
		expect(aiBackgroundMode('live', 'production')).toBe('live');
		expect(aiBackgroundMode('batch', 'test')).toBe('batch');
		expect(() => parseEnv({ ...valid, AI_BACKGROUND_MODE: 'sometimes' })).toThrow();
	});

	it('reads the live concurrency as a number from 1 to 256', () => {
		expect(parseEnv({ ...valid, AI_LIVE_CONCURRENCY: '48' }).AI_LIVE_CONCURRENCY).toBe(48);
		expect(() => parseEnv({ ...valid, AI_LIVE_CONCURRENCY: '0' })).toThrow();
		expect(() => parseEnv({ ...valid, AI_LIVE_CONCURRENCY: 'many' })).toThrow();
	});
});
