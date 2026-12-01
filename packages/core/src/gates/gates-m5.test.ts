import { describe, expect, it } from 'vitest';
import { runDuplicates, similarity } from './g8';
import { buildProgram, CASE_ENTRY, ORIGIN_ENTRY } from './prelude';
import { runGates } from './run';
import {
	GateInfrastructureError,
	type CaseBatch,
	type CaseOutput,
	type DuplicateCandidate,
	type GateModels,
	type GatePorts,
	type GateSchemas,
	type GateTemplate,
	type TextReview
} from './types';
import type { CheckerSpec, Json } from '../index';

const template = (overrides: Partial<GateTemplate> = {}): GateTemplate => ({
	answerType: 'set',
	promptTemplateMd: 'Find the roots of x^2 - {{s}}x + {{p}}.',
	paramSchema: {
		schema_version: 1,
		params: { s: { type: 'integer' }, p: { type: 'integer' } }
	},
	generatorCode: 'def generate(rng):\n    return {"s": 3, "p": 2}\n',
	solverCode: 'def solve(p):\n    return {"answer": [1, 2]}\n',
	checkerSpec: { schema_version: 1, primitive: 'number_set' },
	distractors: null,
	expectedSeconds: 120,
	...overrides
});

const schemas: GateSchemas = {
	parseChecker: () => ({ ok: true }),
	answerPrimitive: (spec) => spec.primitive ?? 'number_set',
	parseAnswer: (_primitive, answer) =>
		Array.isArray(answer) ? { ok: true } : { ok: false, issues: ['not a list'] }
};

function evaluate(node: Json): number {
	if (typeof node === 'number') return node;
	if (Array.isArray(node)) {
		const [head, ...rest] = node;
		const values = rest.map((entry) => evaluate(entry));
		if (head === 'Add') return values[0]! + values[1]!;
		if (head === 'Subtract') return values[0]! - values[1]!;
		if (head === 'Multiply') return values[0]! * values[1]!;
		if (head === 'Divide') return values[0]! / values[1]!;
	}
	return Number.NaN;
}
const sameSet = (a: Json, b: Json) => {
	const x = (a as Json[]).map(evaluate).sort();
	const y = (b as Json[]).map(evaluate).sort();
	return x.length === y.length && x.every((value, index) => value === y[index]);
};

interface Fakes {
	origin?: { lecturer: Json; solver: Json } | Error;
	models?: GateModels;
	originCalls?: string[];
	/** Extra parameters of every sample, such as the options of a choice. */
	params?: Record<string, Json>;
}

function ports(fakes: Fakes = {}): GatePorts {
	const output: CaseOutput = {
		params: { s: 3, p: 2, ...fakes.params },
		answer: [1, 2],
		distractors: []
	};
	return {
		schemas,
		models: fakes.models,
		verifier: {
			engine: 'fake/1',
			check: (spec: CheckerSpec, answer: Json) =>
				Promise.resolve({
					verdict: sameSet(spec['expected'] as Json, answer) ? 'correct' : 'incorrect',
					reason: null,
					message: null
				})
		},
		runner: {
			runCases(code, entry, seeds): Promise<CaseBatch> {
				if (entry === ORIGIN_ENTRY) {
					fakes.originCalls?.push(code);
					const made = fakes.origin;
					const results =
						made instanceof Error
							? [
									{
										ok: false as const,
										error: { type: 'ValueError', message: made.message },
										stdout: ''
									}
								]
							: [
									{
										ok: true as const,
										value: JSON.stringify({ params: { s: 3, p: 2 }, ...made }),
										stdout: ''
									}
								];
					return Promise.resolve({ status: 'ok', results, isolation: 'fake' });
				}
				expect(entry).toBe(CASE_ENTRY);
				return Promise.resolve({
					status: 'ok',
					results: seeds.map(() => ({
						ok: true as const,
						value: JSON.stringify(output),
						stdout: ''
					})),
					isolation: 'fake'
				});
			}
		}
	};
}

const run = (t: GateTemplate, p: GatePorts, extra: Parameters<typeof runGates>[2] | object = {}) =>
	runGates(t, p, {
		fingerprint: 'f',
		clock: () => Date.parse('2026-11-30T10:00:00Z'),
		...extra
	});
const gate = (report: Awaited<ReturnType<typeof run>>, id: string) =>
	report.gates.find((g) => g.id === id)!;

describe('the template helper library', () => {
	it('is part of the program of every template', () => {
		const program = buildProgram({ generator: 'g', solver: 's', distractors: [] });
		expect(program).toContain('def matrix_with_eigenvalues');
		expect(program).toContain('exec(compile(LIBRARY');
	});
});

describe('G3 origin', () => {
	const origin = { code: 'def origin():\n    return {}', solutionText: 'The roots are 1 and 2.' };

	it('does not apply without an origin task', async () => {
		const report = await run(template(), ports());
		expect(gate(report, 'G3')).toMatchObject({ status: 'skipped' });
		expect(report.overall).toBe('passed');
	});

	it('passes when the solver gives the lecturer’s answer, and runs the origin code', async () => {
		const originCalls: string[] = [];
		const report = await run(
			template(),
			ports({ origin: { lecturer: [2, 1], solver: [1, 2] }, originCalls }),
			{ origin }
		);
		expect(gate(report, 'G3').status).toBe('passed');
		expect(originCalls[0]).toContain('ORIGIN = "def origin()');
		expect(report.manual_review).toBeUndefined();
	});

	it('fails with both values when the solver differs, and asks for a person to look', async () => {
		const report = await run(template(), ports({ origin: { lecturer: [1, 2], solver: [1, 3] } }), {
			origin
		});
		const g3 = gate(report, 'G3');
		expect(g3.status).toBe('failed');
		expect(g3.failures[0]).toMatchObject({
			code: 'origin_mismatch',
			evidence: { lecturer: [1, 2], solver: [1, 3], lecturer_solution: origin.solutionText },
			counterexample: { label: 'origin', correct: [1, 2], tried: [1, 3] }
		});
		expect(report.overall).toBe('failed');
		expect(report.manual_review).toBe(true);
		// The warning gates do not spend a model call on a template that failed a hard gate.
		expect(gate(report, 'G6').status).toBe('skipped');
	});

	it('does not ask for a person when a second hard gate failed too', async () => {
		const report = await run(
			template({ checkerSpec: { schema_version: 1, primitive: 'number_set', expected: [9] } }),
			ports({ origin: { lecturer: [1, 2], solver: [1, 3] } }),
			{ origin }
		);
		expect(gate(report, 'G4').status).toBe('failed');
		expect(report.manual_review).toBeUndefined();
	});

	it('reports a lecturer answer of the wrong shape and an origin that raises', async () => {
		const shape = await run(template(), ports({ origin: { lecturer: 'two', solver: [1, 2] } }), {
			origin
		});
		expect(gate(shape, 'G3').failures[0]).toMatchObject({ code: 'origin_answer_shape' });
		const raised = await run(template(), ports({ origin: new Error('no such name') }), {
			origin
		});
		expect(gate(raised, 'G3').failures[0]).toMatchObject({
			code: 'origin_run_error',
			evidence: { message: 'no such name' }
		});
	});
});

const review = (overrides: Partial<TextReview> = {}): TextReview => ({
	revealsAnswer: false,
	ambiguous: false,
	otherNotation: false,
	missingReference: false,
	notes: '',
	...overrides
});

describe('G6 and G7 with the validator model', () => {
	const models = (answers: (Json | null)[], text: TextReview = review()): GateModels => {
		let call = 0;
		return {
			blindSolve: () => Promise.resolve({ answer: answers[call++] ?? null }),
			reviewText: () => Promise.resolve(text)
		};
	};

	it('passes G6 when two of three answers are accepted', async () => {
		const report = await run(template(), ports({ models: models([[1, 2], [2, 1], [5]]) }));
		expect(gate(report, 'G6')).toMatchObject({ status: 'passed', stats: { accepted: 2 } });
		expect(report.overall).toBe('passed');
	});

	it('warns on G6 when only one is accepted, and the template stays valid', async () => {
		const report = await run(template(), ports({ models: models([[1, 2], [4], 'x']) }));
		const g6 = gate(report, 'G6');
		expect(g6.status).toBe('warning');
		expect(g6.failures.map((f) => f.code).sort()).toEqual([
			'blind_answer_rejected',
			'blind_answer_shape'
		]);
		expect(report.overall).toBe('passed');
	});

	it('skips G6 and keeps going when the model cannot be asked', async () => {
		const down: GateModels = {
			blindSolve: () => Promise.reject(new GateInfrastructureError('budget reached')),
			reviewText: () => Promise.reject(new GateInfrastructureError('budget reached'))
		};
		const report = await run(template(), ports({ models: down }));
		expect(gate(report, 'G6').status).toBe('skipped');
		expect(gate(report, 'G7').status).toBe('passed');
		expect(report.overall).toBe('passed');
	});

	it('warns on G7 for each fault the model names', async () => {
		const report = await run(
			template(),
			ports({
				models: models(
					[
						[1, 2],
						[1, 2],
						[1, 2]
					],
					review({ ambiguous: true, missingReference: true, notes: 'which figure?' })
				)
			})
		);
		const g7 = gate(report, 'G7');
		expect(g7.status).toBe('warning');
		expect(g7.failures.map((f) => f.code)).toEqual(['text_ambiguous', 'text_missing_reference']);
	});

	it('shows the model the options of a choice next to the text, as G6 does', async () => {
		const seen: { review?: unknown; solve?: unknown } = {};
		const options = [
			{ id: 'a', text_md: 'one and two' },
			{ id: 'b', text_md: 'three' }
		];
		await run(
			template({
				paramSchema: {
					schema_version: 1,
					params: { s: { type: 'integer' }, p: { type: 'integer' }, options: { type: 'list' } }
				}
			}),
			ports({
				params: { options },
				models: {
					blindSolve: (task) => {
						seen.solve ??= task.options;
						return Promise.resolve({ answer: [1, 2] });
					},
					reviewText: (task) => {
						seen.review = task.options;
						return Promise.resolve(review());
					}
				}
			})
		);
		const expected = [
			{ id: 'a', text: 'one and two' },
			{ id: 'b', text: 'three' }
		];
		expect(seen.solve).toEqual(expected);
		expect(seen.review).toEqual(expected);
	});

	it('finds an answer written into the task without a model', async () => {
		const report = await run(
			template({ promptTemplateMd: 'The roots of x^2 - {{s}}x + {{p}} are [1, 2]. Find them.' }),
			ports()
		);
		expect(gate(report, 'G7').failures[0]).toMatchObject({ code: 'text_reveals_answer' });
	});
});

describe('G8 duplicates', () => {
	const other = (overrides: Partial<DuplicateCandidate> = {}): DuplicateCandidate => ({
		id: 't1',
		answerType: 'set',
		promptTemplateMd: 'Compute the eigenvalues of the matrix {{A}}.',
		solverCode: 'def solve(p):\n    return {"answer": 1}',
		...overrides
	});
	const base = template({
		promptTemplateMd: 'Compute the eigenvalues of the matrix {{B}} please.',
		solverCode: 'def solve(p):\n    return {"answer": 2}'
	});

	it('flags a prompt that differs only in numbers and placeholders', () => {
		const g8 = runDuplicates(base, [other()]);
		expect(g8.status).toBe('warning');
		expect(g8.failures[0]).toMatchObject({
			code: 'near_duplicate',
			evidence: { template_id: 't1', same_solver: false }
		});
	});

	it('flags an identical solver, and leaves another kind of task alone', () => {
		const sameSolver = runDuplicates(base, [
			other({
				promptTemplateMd: 'Something else entirely about determinants',
				solverCode: 'def solve(p):\n  return {"answer": 2}  # same'
			})
		]);
		expect(sameSolver.failures[0]!.evidence).toMatchObject({ same_solver: true });
		expect(
			runDuplicates(base, [other({ promptTemplateMd: 'Prove that the trace is linear.' })]).status
		).toBe('passed');
		expect(runDuplicates(base, [other({ answerType: 'matrix' })]).status).toBe('passed');
	});

	it('measures the overlap of words', () => {
		expect(similarity('Find the roots of {{a}}', 'Find the roots of $x^2$')).toBe(1);
		expect(similarity('alpha beta gamma', 'delta epsilon zeta')).toBe(0);
	});
});
