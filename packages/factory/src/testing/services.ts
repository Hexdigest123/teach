import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

/**
 * Starts the real verifier and the real runner (uv, bubblewrap with `REQUIRE_SANDBOX=false`) on
 * free ports, for the tests and the report of the seeded errors. The runner then isolates with
 * bubblewrap, not gVisor, and the report of every gate says so.
 */

const root = (path: string) =>
	fileURLToPath(new URL(`../../../../services/${path}`, import.meta.url));

export const servicesAvailable = (): boolean =>
	spawnSync('uv', ['--version']).status === 0 && spawnSync('bwrap', ['--version']).status === 0;

function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const probe = createServer();
		probe.once('error', reject);
		probe.listen(0, '127.0.0.1', () => {
			const address = probe.address();
			probe.close(() => resolve(typeof address === 'object' && address ? address.port : 0));
		});
	});
}

async function until(url: string, process: ChildProcess, name: string, log: () => string) {
	const deadline = Date.now() + 120_000;
	for (;;) {
		try {
			const response = await fetch(url);
			if (response.ok) return;
		} catch {
			// not up yet
		}
		if (process.exitCode !== null || Date.now() > deadline)
			throw new Error(`The ${name} did not start:\n${log().slice(-1500)}`);
		await new Promise((resolve) => setTimeout(resolve, 250));
	}
}

export interface RunningServices {
	verifierUrl: string;
	runnerUrl: string;
	stop(): Promise<void>;
}

export async function startServices(): Promise<RunningServices> {
	const [verifierPort, runnerPort] = [await freePort(), await freePort()];
	let verifierLog = '';
	let runnerLog = '';
	const verifier = spawn(
		'uv',
		['run', '--directory', root('verifier'), 'python', '-m', 'verifier'],
		{
			env: {
				...process.env,
				VERIFIER_PORT: String(verifierPort),
				VERIFIER_WORKERS: '2',
				VERIFIER_LOG_LEVEL: 'warning'
			},
			stdio: ['ignore', 'ignore', 'pipe']
		}
	);
	verifier.stderr?.on('data', (chunk: Buffer) => (verifierLog += chunk.toString()));
	const runner = spawn('uv', ['run', '--project', root('runner'), 'python', '-m', 'runner'], {
		env: {
			PATH: process.env['PATH'],
			HOME: process.env['HOME'],
			REQUIRE_SANDBOX: 'false',
			RUNNER_HOST: '127.0.0.1',
			RUNNER_PORT: String(runnerPort)
		},
		stdio: ['ignore', 'ignore', 'pipe']
	});
	runner.stderr?.on('data', (chunk: Buffer) => (runnerLog += chunk.toString()));
	const verifierUrl = `http://127.0.0.1:${verifierPort}`;
	const runnerUrl = `http://127.0.0.1:${runnerPort}`;
	try {
		await Promise.all([
			until(`${verifierUrl}/health`, verifier, 'verifier', () => verifierLog),
			until(`${runnerUrl}/health`, runner, 'runner', () => runnerLog)
		]);
	} catch (error) {
		verifier.kill('SIGKILL');
		runner.kill('SIGKILL');
		throw error;
	}
	return {
		verifierUrl,
		runnerUrl,
		async stop() {
			verifier.kill('SIGTERM');
			runner.kill('SIGKILL');
			await new Promise((resolve) => setTimeout(resolve, 200));
		}
	};
}
