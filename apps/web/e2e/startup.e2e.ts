import { spawn } from 'node:child_process';
import path from 'node:path';
import { expect, request as newClient, test } from '@playwright/test';

const webDir = path.resolve(import.meta.dirname, '..');

/** A port of its own for each worker, away from the one the main server uses. */
function ownPort(): number {
	return 4200 + test.info().parallelIndex;
}

function validEnv(port: number) {
	return {
		PORT: String(port),
		ORIGIN: `http://localhost:${port}`,
		DATABASE_URL: 'postgres://teach:teach@localhost:5432/teach',
		REDIS_URL: 'redis://localhost:6379',
		BETTER_AUTH_SECRET: 'fake-secret-for-e2e-only-0123456789abcdef0123',
		SMTP_HOST: 'localhost',
		SMTP_PORT: '1025',
		SMTP_SECURE: 'false',
		MAIL_FROM: 'teach@localhost'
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
function start(env: Record<string, string>): Server {
	const child = spawn('bun', ['./build'], {
		cwd: webDir,
		env: { PATH: process.env.PATH ?? '', ...env }
	});
	let output = '';
	child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
	child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));

	// A server that is still running after this long is killed, and then has no exit code.
	const timer = setTimeout(() => child.kill('SIGKILL'), 15_000);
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
