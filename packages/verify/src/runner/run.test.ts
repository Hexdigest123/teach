import { describe, expect, it } from 'vitest';
import { RunnerError, type RunRequest, type RunResponse, type Runner } from './client';
import { runLearnerFunctions } from './run';
import { Float, Tuple } from './wire';

const base: Omit<RunResponse, 'results' | 'status'> = {
	stderr: '',
	stderrTruncated: false,
	exitCode: 0,
	signal: null,
	timing: { wallMs: 1, cpuMs: 1 },
	isolation: { name: 'bubblewrap', level: 'weak' }
};

const okResult = (index: number) => ({
	index,
	ok: true as const,
	value: { int: String(index) },
	stdout: '',
	stdoutTruncated: false,
	wallMs: 1,
	cpuMs: 1
});

function runnerReturning(
	make: (request: RunRequest) => RunResponse | Error
): Runner & { seen: RunRequest[] } {
	const seen: RunRequest[] = [];
	return {
		seen,
		run(request) {
			seen.push(request);
			const out = make(request);
			return out instanceof Error ? Promise.reject(out) : Promise.resolve(out);
		}
	};
}

describe('runLearnerFunctions', () => {
	it('converts inputs to wire values and returns outputs per function', async () => {
		const runner = runnerReturning((r) => ({
			...base,
			status: 'ok',
			results: r.inputs.map((_, i) => okResult(i))
		}));
		const run = await runLearnerFunctions(runner, {
			code: 'x',
			functions: [
				{ entry: 'a', inputs: [[1, new Float(0.5)], [new Tuple([2n])]] },
				{ entry: 'b', inputs: [[]] }
			]
		});
		expect(run.kind).toBe('completed');
		if (run.kind !== 'completed') return;
		expect(run.functions.map((f) => f.entry)).toEqual(['a', 'b']);
		expect(runner.seen[0]?.inputs).toEqual([
			[{ int: '1' }, { float: '0.5' }],
			[{ tuple: [{ int: '2' }] }]
		]);
		expect(run.isolation.level).toBe('weak');
	});

	it('passes a stopped execution on as outputs with its status, not as a verdict', async () => {
		const runner = runnerReturning(() => ({
			...base,
			status: 'timeout',
			signal: 'SIGKILL',
			exitCode: null,
			results: [
				okResult(0),
				{ ...okResult(1), ok: false as const, error: { type: 'NotRun', message: 'x' } }
			]
		}));
		const run = await runLearnerFunctions(runner, {
			code: 'x',
			functions: [{ entry: 'a', inputs: [[], []] }]
		});
		expect(run).toMatchObject({
			kind: 'completed',
			functions: [{ kind: 'outputs', status: 'timeout' }]
		});
		expect(JSON.stringify(run)).not.toMatch(/verdict|passed|correct/);
	});

	it('reports a load error for that function', async () => {
		const runner = runnerReturning(() => ({
			...base,
			status: 'load_error',
			results: [],
			loadError: { error: { type: 'SyntaxError', message: 'bad' }, stdout: '' }
		}));
		const run = await runLearnerFunctions(runner, {
			code: 'x',
			functions: [{ entry: 'a', inputs: [[]] }]
		});
		expect(run).toMatchObject({
			kind: 'completed',
			functions: [{ kind: 'load_error', error: { type: 'SyntaxError' } }]
		});
	});

	it.each(['unreachable', 'timeout', 'busy', 'server_error'] as const)(
		'degrades a runner failure (%s) to inconclusive',
		async (code) => {
			const runner = runnerReturning(() => new RunnerError(code, 'down'));
			expect(
				await runLearnerFunctions(runner, { code: 'x', functions: [{ entry: 'a', inputs: [[]] }] })
			).toEqual({
				kind: 'inconclusive',
				code,
				message: 'down'
			});
		}
	);

	it('treats a wrong number of results as inconclusive', async () => {
		const runner = runnerReturning(() => ({ ...base, status: 'ok', results: [okResult(0)] }));
		const run = await runLearnerFunctions(runner, {
			code: 'x',
			functions: [{ entry: 'a', inputs: [[], []] }]
		});
		expect(run).toMatchObject({ kind: 'inconclusive', code: 'bad_response' });
	});

	it('stops at the first runner failure', async () => {
		let calls = 0;
		const runner = runnerReturning(() => {
			calls++;
			return new RunnerError('busy', 'full');
		});
		await runLearnerFunctions(runner, {
			code: 'x',
			functions: [
				{ entry: 'a', inputs: [[]] },
				{ entry: 'b', inputs: [[]] }
			]
		});
		expect(calls).toBe(1);
	});
});
