import { describe, expect, it, vi } from 'vitest';
import {
	AnswerShapeError,
	checkAnswer,
	primitiveOf,
	validateAnswer,
	verdictFromCheck,
	type CheckableItem
} from './check-answer';
import { VerifierUnavailableError, type VerifierClient } from './client';
import type { CheckResult } from './result';
import type { RunRequest, RunResponse, Runner } from './runner/client';

const result = (patch: Partial<CheckResult> = {}): CheckResult => ({
	verdict: 'correct',
	score: 1,
	reason: null,
	message: null,
	details: {},
	primitive: 'number',
	source: 'cas',
	engine: 'test-1',
	elapsed_ms: 1,
	...patch
});

const verifierReturning = (answer: CheckResult | Error) => {
	const spy = vi.fn<VerifierClient['check']>(() =>
		answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer)
	);
	const client = { check: spy, health: vi.fn(), primitives: vi.fn() } as unknown as VerifierClient;
	return Object.assign(client, { spy });
};

const numberItem: CheckableItem = {
	answerType: 'math',
	key: { checkerSpec: { primitive: 'number', expected: 4 } },
	tests: null
};

const codeItem: CheckableItem = {
	answerType: 'code',
	key: { checkerSpec: { primitive: 'code_io', expected: [4, 9] } },
	tests: {
		entry_points: ['square'],
		hidden: [
			{ input: [2], output: 4 },
			{ input: [3], output: 9 }
		]
	}
};

const base = {
	stderr: '',
	stderrTruncated: false,
	exitCode: 0,
	signal: null,
	timing: { wallMs: 1, cpuMs: 1 },
	isolation: { name: 'bubblewrap', level: 'weak' }
};
const call = (index: number, value: number) => ({
	index,
	ok: true as const,
	value: { int: String(value) },
	stdout: '',
	stdoutTruncated: false,
	wallMs: 1,
	cpuMs: 1
});
const runnerReturning = (response: RunResponse): Runner & { seen: RunRequest[] } => {
	const seen: RunRequest[] = [];
	return {
		seen,
		run: (request) => {
			seen.push(request);
			return Promise.resolve(response);
		}
	};
};

describe('checkAnswer', () => {
	it('sends an answer of a math item to the verifier with the stored specification', async () => {
		const verifier = verifierReturning(result());
		const out = await checkAnswer({ verifier }, numberItem, 4);
		expect(out.verdict).toBe('correct');
		expect(verifier.spy).toHaveBeenCalledWith(
			expect.objectContaining({ primitive: 'number', expected: 4 }),
			4,
			{ timeoutMs: 1500 }
		);
	});

	it('refuses an answer of the wrong shape before the verifier is asked', async () => {
		const verifier = verifierReturning(result());
		await expect(checkAnswer({ verifier }, numberItem, { not: 'math' })).rejects.toBeInstanceOf(
			AnswerShapeError
		);
		await expect(checkAnswer({ verifier }, codeItem, ['not code'])).rejects.toBeInstanceOf(
			AnswerShapeError
		);
		expect(verifier.spy).not.toHaveBeenCalled();
	});

	it('lets an unavailable verifier through, so that the caller can queue the check', async () => {
		const verifier = verifierReturning(new VerifierUnavailableError('network', 'down'));
		await expect(checkAnswer({ verifier }, numberItem, 4)).rejects.toBeInstanceOf(
			VerifierUnavailableError
		);
	});

	it('runs the learner code on the hidden inputs and sends only the outputs to code_io', async () => {
		const verifier = verifierReturning(result({ primitive: 'code_io', source: 'tests' }));
		const runner = runnerReturning({
			...base,
			status: 'ok',
			results: [call(0, 4), call(1, 9)]
		});
		const out = await checkAnswer({ verifier, runner }, codeItem, 'def square(x): return x*x');
		expect(out.source).toBe('tests');
		// The runner got inputs only, never a reference output.
		expect(JSON.stringify(runner.seen)).not.toContain('"output"');
		expect(runner.seen[0]!.entry).toBe('square');
		expect(verifier.spy).toHaveBeenCalledWith(
			expect.objectContaining({ primitive: 'code_io' }),
			[4, 9],
			expect.anything()
		);
	});

	it('marks a call that raised as a failed case and keeps the others', async () => {
		const verifier = verifierReturning(result({ verdict: 'incorrect', score: 0.5 }));
		const runner = runnerReturning({
			...base,
			status: 'ok',
			results: [
				call(0, 4),
				{
					index: 1,
					ok: false,
					error: { type: 'ZeroDivisionError', message: 'x' },
					stdout: '',
					stdoutTruncated: false,
					wallMs: 1,
					cpuMs: 1
				}
			]
		});
		await checkAnswer({ verifier, runner }, codeItem, 'x');
		expect(verifier.spy.mock.calls[0]![1]).toEqual([4, { _error: 'ZeroDivisionError' }]);
	});

	it('judges code that does not load as incorrect without asking the verifier', async () => {
		const verifier = verifierReturning(result());
		const runner = runnerReturning({
			...base,
			status: 'load_error',
			results: [],
			loadError: { error: { type: 'SyntaxError', message: 'bad' }, stdout: '' }
		});
		const out = await checkAnswer({ verifier, runner }, codeItem, 'def (');
		expect(out).toMatchObject({ verdict: 'incorrect', source: 'tests', reason: 'load_error' });
		expect(verifier.spy).not.toHaveBeenCalled();
	});

	it('judges code that never finishes as incorrect, and an unreachable runner as inconclusive', async () => {
		const verifier = verifierReturning(result());
		const stopped = (index: number) => ({
			index,
			ok: false as const,
			error: { type: 'Timeout', message: 'x' },
			stdout: '',
			stdoutTruncated: false,
			wallMs: 1,
			cpuMs: 1
		});
		const slow = runnerReturning({ ...base, status: 'timeout', results: [stopped(0), stopped(1)] });
		expect(await checkAnswer({ verifier, runner: slow }, codeItem, 'while 1: pass')).toMatchObject({
			verdict: 'incorrect',
			reason: 'timeout'
		});
		const gone: Runner = {
			run: () =>
				Promise.reject(Object.assign(new Error('x'), { name: 'RunnerError', code: 'unreachable' }))
		};
		// An error that is not a RunnerError is not swallowed.
		await expect(checkAnswer({ verifier, runner: gone }, codeItem, 'x')).rejects.toThrow();
		const none = await checkAnswer({ verifier }, codeItem, 'x');
		expect(none.verdict).toBe('inconclusive');
	});
});

describe('validateAnswer and primitiveOf', () => {
	it('reads the primitive that decides how an answer is shaped', () => {
		expect(primitiveOf({ primitive: 'set_equal', element: 'number', expected: [1] })).toBe(
			'number_set'
		);
		expect(() => validateAnswer(numberItem, 4)).not.toThrow();
		expect(() => primitiveOf({ primitive: 'nope' })).toThrow(AnswerShapeError);
	});
});

describe('verdictFromCheck', () => {
	it('maps a result to the fields of a verdict', () => {
		expect(verdictFromCheck(result())).toMatchObject({
			source: 'cas',
			outcome: 'correct',
			score: 1
		});
		expect(verdictFromCheck(result({ verdict: 'incorrect', score: 0 })).outcome).toBe('incorrect');
		expect(verdictFromCheck(result({ verdict: 'incorrect', score: 0.5 })).outcome).toBe('partial');
		const wrong = verdictFromCheck(
			result({ verdict: 'incorrect', score: 0, details: { first_wrong_step: 2 } })
		);
		expect(wrong.firstErrorStep).toBe(3);
	});
	it('gives an inconclusive result no score', () => {
		expect(
			verdictFromCheck(result({ verdict: 'inconclusive', score: 0, reason: 'timeout' }))
		).toMatchObject({ outcome: 'inconclusive', score: 0 });
	});
});
