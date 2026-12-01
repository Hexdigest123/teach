import { spawn } from 'node:child_process';
import path from 'node:path';
import { expect, request as newClient, test } from '@playwright/test';
import { Redis } from 'ioredis';
import { accountOf } from './invitation-support.ts';
import { createAcceptedPerson, isolate, signInWithoutPage } from './support.ts';

const webDir = path.resolve(import.meta.dirname, '..');

/**
 * A port of its own for each worker, away from the one the main server uses. A checkout that
 * runs these tests at the same time sets its own E2E_PORT, and gets ports of its own with it.
 */
function ownPort(): number {
	return Number(process.env.E2E_PORT ?? 4173) + 27 + test.info().parallelIndex;
}

function validEnv(port: number) {
	return {
		PORT: String(port),
		ORIGIN: `http://localhost:${port}`,
		// The database and the Redis database of the run, which the configuration put into the environment.
		DATABASE_URL: process.env.DATABASE_URL ?? '',
		REDIS_URL: process.env.REDIS_URL ?? '',
		BETTER_AUTH_SECRET: 'fake-secret-for-e2e-only-0123456789abcdef0123',
		SMTP_HOST: 'localhost',
		SMTP_PORT: '1025',
		SMTP_SECURE: 'false',
		MAIL_FROM: 'teach@localhost',
		MISTRAL_API_KEY: 'fake-mistral-key-for-e2e-only'
	};
}

interface Server {
	/** Everything the server wrote so far. */
	output: () => string;
	/** Resolves with the exit code, or null when the server had to be killed. */
	exited: Promise<number | null>;
	/** Asks the server to stop, as a deployment does. */
	stop: () => void;
}

/** Starts the built server with exactly these variables. No .env file is read. */
function start(env: Record<string, string>, lifetimeMs = 15_000): Server {
	const child = spawn('bun', ['./build'], {
		cwd: webDir,
		env: { PATH: process.env.PATH ?? '', ...env }
	});
	let output = '';
	child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
	child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));

	// A server that is still running after this long is killed, and then has no exit code.
	const timer = setTimeout(() => child.kill('SIGKILL'), lifetimeMs);
	const exited = new Promise<number | null>((resolve, reject) => {
		child.on('error', reject);
		child.on('close', (code) => {
			clearTimeout(timer);
			resolve(code);
		});
	});
	return { output: () => output, exited, stop: () => child.kill('SIGTERM') };
}

/** Asks the server to stop and expects it to end by itself, soon and cleanly. */
async function expectCleanStop(server: Server): Promise<void> {
	const asked = Date.now();
	server.stop();
	expect(await server.exited).toBe(0);
	expect(Date.now() - asked).toBeLessThan(5_000);
}

test.describe('a server with an invalid environment does not start', () => {
	test('a missing variable is named', async () => {
		const env: Record<string, string> = validEnv(ownPort());
		delete env.REDIS_URL;
		const server = start(env);

		expect(await server.exited).toBeGreaterThan(0);
		expect(server.output()).toMatch(/REDIS_URL\s+- is not set/);
		expect(server.output()).not.toContain('Listening');
	});

	test('an invalid variable is named, and its value is not printed', async () => {
		const server = start({
			...validEnv(ownPort()),
			DATABASE_URL: 'mysql://app:hunter2@db.internal/teach'
		});

		expect(await server.exited).toBeGreaterThan(0);
		expect(server.output()).toContain('DATABASE_URL');
		expect(server.output()).not.toContain('hunter2');
		expect(server.output()).not.toContain('Listening');
	});
});

test.describe('a running server', () => {
	test('closes its connections and ends when asked to stop', async () => {
		const port = ownPort();
		const server = start(validEnv(port));
		const client = await newClient.newContext();
		try {
			await expect.poll(server.output, { timeout: 10_000 }).toContain('Listening');
			// This opens the database pool and the Redis connection.
			expect((await client.get(`http://localhost:${port}/health`)).status()).toBe(200);
		} finally {
			// An idle connection of the client would hold the server back.
			await client.dispose();
		}
		await expectCleanStop(server);
	});
});

test.describe('a server with the secret of .env.example', () => {
	// The placeholder is published with the code. Real people sign in over https, and there it is refused.
	const placeholder = 'fake-secret-for-local-development-only-0123456789abcdef';

	test('does not start on https, names the variable and does not print the value', async () => {
		const port = ownPort();
		const server = start({
			...validEnv(port),
			ORIGIN: `https://localhost:${port}`,
			BETTER_AUTH_SECRET: placeholder
		});

		expect(await server.exited).toBeGreaterThan(0);
		expect(server.output()).toContain('BETTER_AUTH_SECRET');
		expect(server.output()).not.toContain('fake-secret');
		expect(server.output()).not.toContain('Listening');
	});

	test('starts on http, as it does for development and tests', async () => {
		const port = ownPort();
		const server = start({ ...validEnv(port), BETTER_AUTH_SECRET: placeholder });
		const client = await newClient.newContext();
		try {
			await expect.poll(server.output, { timeout: 10_000 }).toContain('Listening');
			expect((await client.get(`http://localhost:${port}/health`)).status()).toBe(200);
		} finally {
			await client.dispose();
		}
		await expectCleanStop(server);
	});
});

test.describe('a server whose Redis cannot be reached', () => {
	test('starts, answers 503 on its health endpoint, names Redis, and can still stop', async () => {
		const port = ownPort();
		// Valid as a setting, but nothing listens on port 1.
		const server = start({ ...validEnv(port), REDIS_URL: 'redis://127.0.0.1:1' });
		const client = await newClient.newContext();
		try {
			await expect.poll(server.output, { timeout: 10_000 }).toContain('Listening');

			const response = await client.get(`http://localhost:${port}/health`);
			expect(response.status()).toBe(503);
			expect(await response.json()).toEqual({
				status: 'fail',
				checks: { database: 'ok', redis: 'fail' }
			});

			// The reason goes to the log, as one line of JSON.
			await expect
				.poll(server.output)
				.toMatch(/"event":"health_check_failed","check":"redis","reason":"[A-Za-z]+"/);

			// Pages that do not need Redis still work.
			expect((await client.get(`http://localhost:${port}/styleguide`)).status()).toBe(200);
		} finally {
			await client.dispose();
		}
		// A client that keeps trying to reconnect must not keep the process alive.
		await expectCleanStop(server);
	});
});

// The logical database of Redis that the next test owns. Nothing else uses it: the development
// stack keeps to database 0, the unit test of an emptied Redis to 9, the tests of the queues to 10,
// of the sessions to 11 and the browser tests to 12; the queue tests leave keys behind, so this one
// may not share their database. It is emptied with SCAN and UNLINK and never with FLUSHDB or FLUSHALL.
const emptiedDatabase = 14;

async function emptyOwnDatabase(redis: Redis): Promise<void> {
	let cursor = '0';
	do {
		const [next, keys] = await redis.scan(cursor, 'COUNT', 500);
		cursor = next;
		// What a server of this app keeps is under `auth:`; anything else is not ours to remove.
		expect(keys.filter((key) => !key.startsWith('auth:'))).toEqual([]);
		if (keys.length > 0) await redis.unlink(...keys);
	} while (cursor !== '0');
}

test.describe('a server whose Redis was emptied', () => {
	test('starts and serves, signs people out, and keeps their accounts', async ({ browser }) => {
		const port = ownPort();
		const baseURL = `http://localhost:${port}`;
		const redis = new Redis(`redis://localhost:6379/${emptiedDatabase}`);
		await emptyOwnDatabase(redis);
		const server = start(
			{
				...validEnv(port),
				REDIS_URL: `redis://localhost:6379/${emptiedDatabase}`,
				// The tests give each person an address of their own with X-Forwarded-For.
				ADDRESS_HEADER: 'x-forwarded-for'
			},
			60_000
		);
		const context = await browser.newContext({ baseURL, locale: 'de-DE' });
		const page = await context.newPage();
		const profile = () => page.request.get('/settings/profile', { maxRedirects: 0 });
		const servesAnonymous = async () => {
			const health = await page.request.get('/health');
			expect(health.status()).toBe(200);
			expect(await health.json()).toEqual({
				status: 'ok',
				checks: { database: 'ok', redis: 'ok' }
			});
			const signIn = await page.request.get('/sign-in');
			expect(signIn.status()).toBe(200);
			expect(await signIn.text()).toContain('Anmelden');
		};
		try {
			await expect.poll(server.output, { timeout: 10_000 }).toContain('Listening');
			expect(await redis.dbsize()).toBe(0);
			await servesAnonymous();

			const person = await createAcceptedPerson();
			await isolate(page);
			await signInWithoutPage(page, baseURL, person.email);
			expect((await profile()).status()).toBe(200);
			expect(await redis.dbsize()).toBeGreaterThan(0);

			// Redis is emptied while the server runs.
			await emptyOwnDatabase(redis);
			expect(await redis.dbsize()).toBe(0);

			// The cookie is still in the browser, and the person is signed out: sent to sign in.
			const signedOut = await profile();
			expect(signedOut.status()).toBe(303);
			expect(signedOut.headers().location).toMatch(/^\/sign-in\?redirectTo=/);
			await servesAnonymous();
			expect((await accountOf(person.email)).account?.id).toBe(person.id);

			// And signing in again works.
			await signInWithoutPage(page, baseURL, person.email);
			expect((await profile()).status()).toBe(200);
		} finally {
			await context.close();
			await emptyOwnDatabase(redis);
			redis.disconnect();
		}
		await expectCleanStop(server);
	});
});
