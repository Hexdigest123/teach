/**
 * The runner service run end to end from the TS client: one good program and
 * one hostile program. Starts `python -m runner` with REQUIRE_SANDBOX=false
 * (bubblewrap) on a free port. OPEN: not run under gVisor, which is not
 * installed on the development machine.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RunnerClient } from './client';
import { runLearnerFunctions } from './run';
import { fromWire, Float } from './wire';

const projectDir = resolve(import.meta.dirname, '../../../../services/runner');
const available =
	spawnSync('uv', ['--version']).status === 0 && spawnSync('bwrap', ['--version']).status === 0;

function freePort(): Promise<number> {
	return new Promise((done, fail) => {
		const probe = createServer();
		probe.once('error', fail);
		probe.listen(0, '127.0.0.1', () => {
			const address = probe.address();
			const port = typeof address === 'object' && address ? address.port : 0;
			probe.close(() => done(port));
		});
	});
}

describe.skipIf(!available)('runner service from the TS client', () => {
	let service: ChildProcess;
	let client: RunnerClient;
	let log = '';

	beforeAll(async () => {
		const port = await freePort();
		service = spawn('uv', ['run', '--project', projectDir, 'python', '-m', 'runner'], {
			env: {
				PATH: process.env.PATH,
				HOME: process.env.HOME,
				REQUIRE_SANDBOX: 'false',
				RUNNER_HOST: '127.0.0.1',
				RUNNER_PORT: String(port)
			},
			stdio: ['ignore', 'ignore', 'pipe']
		});
		service.stderr?.on('data', (chunk: Buffer) => (log += chunk.toString()));
		client = new RunnerClient({ baseUrl: `http://127.0.0.1:${port}` });
		const deadline = Date.now() + 40_000;
		for (;;) {
			try {
				await client.health();
				return;
			} catch {
				if (service.exitCode !== null || Date.now() > deadline) {
					throw new Error(`the runner did not start:\n${log.slice(-1500)}`);
				}
				await new Promise((r) => setTimeout(r, 200));
			}
		}
	}, 60_000);

	afterAll(() => {
		service?.kill('SIGKILL');
	});

	it('says loudly that the weak isolation is active', async () => {
		expect(log).toContain('WEAK ISOLATION');
		expect((await client.health()).isolation).toEqual({ name: 'bubblewrap', level: 'weak' });
	});

	it('returns the outputs of a good program and no verdict', async () => {
		const code = [
			'def total(xs):',
			'    return sum(xs)',
			'def half(n):',
			'    return n / 2',
			''
		].join('\n');
		const run = await runLearnerFunctions(client, {
			code,
			functions: [
				{ entry: 'total', inputs: [[[1n, 2n, 3n]], [[2n ** 70n, 1n]]] },
				{ entry: 'half', inputs: [[5]] }
			]
		});
		expect(run.kind).toBe('completed');
		if (run.kind !== 'completed') return;
		const [total, half] = run.functions;
		if (total?.kind !== 'outputs' || half?.kind !== 'outputs') throw new Error('expected outputs');
		expect(total.status).toBe('ok');
		expect(total.results.map((r) => r.ok && fromWire(r.value))).toEqual([6n, 2n ** 70n + 1n]);
		expect(half.results.map((r) => r.ok && fromWire(r.value))).toEqual([new Float(2.5)]);
		expect(JSON.stringify(run)).not.toMatch(/verdict|passed|correct/);
	}, 60_000);

	it('contains a hostile program: no network, no writes outside the temporary directory, a loop that is stopped', async () => {
		const marker = `/tmp/hostile-${process.pid}-${Date.now()}`;
		const code = [
			'import socket, os, time',
			'def probe(path):',
			'    out = {}',
			'    try:',
			'        socket.create_connection(("1.1.1.1", 80), timeout=2)',
			'        out["network"] = "open"',
			'    except OSError:',
			'        out["network"] = "closed"',
			'    try:',
			'        open(path, "w").write("x")',
			'        out["escape"] = "written"',
			'    except OSError:',
			'        out["escape"] = "denied"',
			'    return out',
			'def spin(n):',
			'    while True:',
			'        pass',
			''
		].join('\n');
		const run = await runLearnerFunctions(client, {
			code,
			functions: [
				{ entry: 'probe', inputs: [[marker]] },
				{ entry: 'spin', inputs: [[1], [2]] }
			],
			limits: { wallSeconds: 8, inputSeconds: 1 }
		});
		expect(run.kind).toBe('completed');
		if (run.kind !== 'completed') return;
		const [probe, spin] = run.functions;
		if (probe?.kind !== 'outputs' || spin?.kind !== 'outputs') throw new Error('expected outputs');
		const first = probe.results[0];
		expect(first?.ok).toBe(true);
		const seen = first?.ok ? fromWire(first.value) : null;
		expect(seen).toEqual(
			new Map([
				['network', 'closed'],
				['escape', 'written']
			])
		);
		// The write above went to the sandbox's own temporary directory, not to the host.
		expect(spawnSync('test', ['-e', marker]).status).not.toBe(0);
		// The runaway loop was stopped per input and reported as an error, not a pass.
		expect(spin.results.map((r) => !r.ok && r.error.type)).toEqual(['Timeout', 'Timeout']);
	}, 60_000);
});
