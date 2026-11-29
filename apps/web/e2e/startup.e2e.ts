import { spawn } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';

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
		REDIS_URL: 'redis://localhost:6379'
	};
}

interface Server {
	/** Everything the server wrote so far. */
	output: () => string;
	/** Resolves with the exit code, or null when the server had to be stopped. */
	exited: Promise<number | null>;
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

	// A server that is still running after this long is stopped.
	const timer = setTimeout(() => child.kill(), 15_000);
	const exited = new Promise<number | null>((resolve, reject) => {
		child.on('error', reject);
		child.on('close', (code) => {
			clearTimeout(timer);
			resolve(code);
		});
	});
	return { output: () => output, exited, stop: () => child.kill() };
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

test.describe('a server whose Redis cannot be reached', () => {
	test('starts, and its health endpoint answers 503 and names Redis', async ({ request }) => {
		const port = ownPort();
		// Valid as a setting, but nothing listens on port 1.
		const server = start({ ...validEnv(port), REDIS_URL: 'redis://127.0.0.1:1' });
		try {
			await expect.poll(server.output, { timeout: 10_000 }).toContain('Listening');

			const response = await request.get(`http://localhost:${port}/health`);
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
			expect((await request.get(`http://localhost:${port}/styleguide`)).status()).toBe(200);
		} finally {
			server.stop();
			await server.exited;
		}
	});
});
