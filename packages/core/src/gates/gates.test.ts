import { describe, expect, it } from 'vitest';
import { equivalentForms, perturbations } from './forms';
import { buildProgram } from './prelude';
import { formatMath, renderPrompt } from './render';
import { ResolveError, resolveChecker, withStandIns } from './resolve';
import { G2_SEEDS, runGates, statusAfterRun } from './run';
import { checkSchema } from './schema';
import type {
	CaseBatch,
	CaseOutput,
	CheckOutcome,
	GatePorts,
	GateSchemas,
	GateVerifier,
	GateTemplate
} from './types';
import { GateInfrastructureError } from './types';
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
	distractors: {
		schema_version: 1,
		items: [{ misconception: 'sign', solver: 'def solve(p):\n    return {"answer": [-1, -2]}\n' }]
	},
	expectedSeconds: 120,
	...overrides
});

const known = new Set(['number', 'number_set', 'matrix', 'choice', 'eigenpairs']);
const schemas: GateSchemas = {
	parseChecker: (spec) => {
		const primitive = (spec as { primitive?: string }).primitive;
		return primitive !== undefined && known.has(primitive)
			? { ok: true }
			: { ok: false, issues: ['unknown primitive'] };
	},
	answerPrimitive: (spec) => spec.primitive ?? 'number',
	parseAnswer: (primitive, answer) =>
		primitive === 'number_set' && !Array.isArray(answer)
			? { ok: false, issues: ['not a list'] }
			: { ok: true }
};

/** Accepts a set when it holds the same numbers; understands `['Add', x, 0]` and the like. */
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

const setVerifier = (log: Json[] = []) => ({
	engine: 'fake/1',
	check(spec: CheckerSpec, answer: Json): Promise<CheckOutcome> {
		log.push(answer);
		const expected = spec['expected'] as number[];
		const given = (answer as Json[]).map(evaluate).sort();
		const want = [...expected].sort();
		const same = given.length === want.length && given.every((value, i) => value === want[i]);
		return Promise.resolve({
			verdict: same ? 'correct' : 'incorrect',
			reason: null,
			message: null
		});
	}
});

interface Behaviour {
	output?: (seed: number) => CaseOutput | Error;
	batch?: Partial<CaseBatch>;
	runCalls?: number[][];
}
const output = (seed: number): CaseOutput => ({
	params: { s: 3, p: 2 + (seed % 2) * 0 },
	answer: [1, 2],
	distractors: [{ misconception: 'sign', answer: [-1, -2] }]
});

function ports(behaviour: Behaviour = {}, verifier: GateVerifier = setVerifier()): GatePorts {
	return {
		schemas,
		verifier,
		runner: {
			runCases(_code, _entry, seeds) {
				behaviour.runCalls?.push([...seeds]);
				const results = seeds.map((seed) => {
					const made = (behaviour.output ?? output)(seed);
					return made instanceof Error
						? { ok: false as const, error: { type: made.name, message: made.message }, stdout: '' }
						: { ok: true as const, value: JSON.stringify(made), stdout: '' };
				});
				return Promise.resolve({ status: 'ok', results, isolation: 'fake', ...behaviour.batch });
			}
		}
	};
}

const run = (t: GateTemplate, p: GatePorts) =>
	runGates(t, p, { fingerprint: 'f', clock: () => Date.parse('2026-11-30T10:00:00Z') });
const gate = (report: Awaited<ReturnType<typeof run>>, id: string) =>
	report.gates.find((g) => g.id === id)!;

describe('G1', () => {
	it('passes a complete template', () => {
		expect(checkSchema(template(), schemas)).toEqual([]);
	});

	it.each<[string, Partial<GateTemplate>, string]>([
		['an empty prompt', { promptTemplateMd: '  ' }, 'prompt_empty'],
		[
			'a placeholder without a parameter',
			{ promptTemplateMd: 'Find {{q}}.' },
			'placeholder_unknown'
		],
		['no parameter schema', { paramSchema: null }, 'param_schema_missing'],
		[
			'a parameter of unknown type',
			{ paramSchema: { schema_version: 1, params: { s: { type: 'quaternion' } } } },
			'param_schema_invalid'
		],
		['no generator', { generatorCode: null }, 'generator_missing'],
		['a generator without generate()', { generatorCode: 'x = 1' }, 'generator_entry'],
		['no solver', { solverCode: '' }, 'solver_missing'],
		['a solver without solve()', { solverCode: 'def other(p): pass' }, 'solver_entry'],
		['no checker', { checkerSpec: null }, 'checker_missing'],
		[
			'an unknown primitive',
			{ checkerSpec: { schema_version: 1, primitive: 'telepathy' } },
			'checker_invalid'
		],
		[
			'a checker that does not fit the answer type',
			{ checkerSpec: { schema_version: 1, primitive: 'matrix' } },
			'checker_answer_type'
		],
		[
			'a distractor without a solver',
			{ distractors: { schema_version: 1, items: [{ misconception: 'x' }] } },
			'distractors_invalid'
		],
		[
			'a distractor with an empty misconception',
			{
				distractors: {
					schema_version: 1,
					items: [{ misconception: '', solver: 'def solve(p): pass' }]
				}
			},
			'distractor_invalid'
		],
		['no time', { expectedSeconds: 0 }, 'expected_seconds']
	])('fails %s', (_name, overrides, code) => {
		expect(checkSchema(template(overrides), schemas).map((f) => f.code)).toContain(code);
	});
});

describe('the library of forms', () => {
	const number: CheckerSpec = { schema_version: 1, primitive: 'number' };
	it('writes a value in other forms and perturbs it', () => {
		expect(equivalentForms(number, 2).map((f) => f.label)).toEqual([
			'plus_zero',
			'times_one',
			'unsimplified',
			'decimal'
		]);
		expect(equivalentForms(number, ['Rational', 3, 8]).at(-1)!.answer).toEqual({ num: '0.375' });
		expect(equivalentForms(number, ['Rational', 1, 3]).map((f) => f.label)).not.toContain(
			'decimal'
		);
		expect(perturbations(number, 2).map((f) => f.label)).toEqual(['plus_one', 'minus_one']);
	});

	it('reorders and rescales', () => {
		const set: CheckerSpec = { schema_version: 1, primitive: 'number_set' };
		expect(equivalentForms(set, [1, 2, 3]).find((f) => f.label === 'reordered')!.answer).toEqual([
			3, 2, 1
		]);
		expect(perturbations(set, [1, 2]).map((f) => f.label)).toContain('element_dropped');
		expect(perturbations(set, [1]).map((f) => f.label)).not.toContain('element_dropped');
		const span: CheckerSpec = { schema_version: 1, primitive: 'span' };
		const vectors = [
			['List', 1, 0],
			['List', 0, 1]
		];
		expect(equivalentForms(span, vectors).find((f) => f.label === 'rescaled')!.answer).toEqual([
			['List', ['Multiply', 2, 1], ['Multiply', 2, 0]],
			['List', ['Multiply', 2, 0], ['Multiply', 2, 1]]
		]);
		// A span of the whole plane cannot be shown to change by a nudge of one entry.
		expect(perturbations(span, vectors)).toEqual([]);
	});

	it('changes one entry of a matrix', () => {
		const matrix: CheckerSpec = { schema_version: 1, primitive: 'matrix' };
		const [first] = perturbations(matrix, ['List', ['List', 1, 2], ['List', 3, 4]]);
		expect(first!.answer).toEqual(['List', ['List', ['Add', 1, 1], 2], ['List', 3, 4]]);
	});

	it('offers no other forms when the shape of the answer is fixed', () => {
		expect(equivalentForms({ ...number, form: 'integer' }, 2)).toEqual([]);
		expect(equivalentForms({ ...number, decimal_places: 2 }, 2)).toEqual([]);
		expect(equivalentForms({ ...number, form: 'any' }, 2)).not.toEqual([]);
	});

	it('has an answer that cannot be an option for a choice', () => {
		const choice: CheckerSpec = { schema_version: 1, primitive: 'choice' };
		expect(perturbations(choice, 'b')[0]!.answer).toBe('__not_an_option__');
		expect(perturbations(choice, ['a', 'b'])[0]!.answer).toEqual(['a', 'b', '__not_an_option__']);
	});
});

describe('resolving the checker', () => {
	it('fills in the answer and the parameters', () => {
		const spec: CheckerSpec = {
			schema_version: 1,
			primitive: 'eigenpairs',
			matrix: { $param: 'A' }
		};
		expect(resolveChecker(spec, { A: ['List', ['List', 1]] }, [])).toEqual({
			schema_version: 1,
			primitive: 'eigenpairs',
			matrix: ['List', ['List', 1]]
		});
		expect(resolveChecker({ schema_version: 1, primitive: 'number' }, {}, 5)['expected']).toBe(5);
		expect(
			resolveChecker(
				{ schema_version: 1, primitive: 'number', expected: { $answer: true } },
				{},
				7
			)['expected']
		).toBe(7);
	});

	it('refuses a parameter that is not there', () => {
		expect(() =>
			resolveChecker(
				{ schema_version: 1, primitive: 'eigenpairs', matrix: { $param: 'B' } },
				{ A: 1 },
				1
			)
		).toThrow(ResolveError);
	});

	it('uses stand-ins to look at the shape before anything runs', () => {
		const filled = withStandIns({ schema_version: 1, primitive: 'number_set' }, 0);
		expect(filled['expected']).toEqual([]);
	});
});

describe('rendering', () => {
	it('writes MathJSON as text and fills the placeholders of a prompt', () => {
		expect(formatMath(['List', ['List', 1, 2], ['List', ['Rational', 3, 8], ['Sqrt', 2]]])).toBe(
			'[[1, 2], [3/8, sqrt(2)]]'
		);
		expect(formatMath({ num: '0.375' })).toBe('0.375');
		expect(formatMath(['Add', 'x', ['Negate', 1]])).toBe('(x + -1)');
		expect(renderPrompt('Find {{ A }} and {{b}} and {{c}}.', { A: ['List', 1, 2], b: 5 })).toBe(
			'Find [1, 2] and 5 and {{c}}.'
		);
	});
});

describe('the program for the runner', () => {
	it('embeds the sources as literals, quotes and line breaks included', () => {
		const program = buildProgram({
			generator: 'def generate(rng):\n    return {"a": "x\\"y"}\n',
			solver: 'def solve(p):\n    return {"answer": 1}\n',
			distractors: [
				{ misconception: 'it\'s "wrong"', solver: 'def solve(p): return {"answer": 2}' }
			]
		});
		expect(program).toContain('GENERATOR = "def generate(rng):\\n');
		expect(program).toContain('"misconception": "it\'s \\"wrong\\""');
		expect(program).toContain('def __gate_case(seed)');
	});
});

describe('runGates', () => {
	it('passes a good template and records what it did', async () => {
		const calls: number[][] = [];
		const report = await run(template(), ports({ runCalls: calls }));
		expect(report.overall).toBe('passed');
		expect(report.gates.map((g) => `${g.id}:${g.status}`)).toEqual([
			'G1:passed',
			'G2:passed',
			'G3:skipped',
			'G4:passed',
			'G5:passed',
			'G6:skipped',
			'G7:passed',
			'G8:passed'
		]);
		expect(report.fingerprint).toBe('f');
		expect(report.samples).toHaveLength(3);
		expect(report.samples[0]).toEqual({
			seed: G2_SEEDS[0],
			params: { s: 3, p: 2 },
			answer: [1, 2]
		});
		expect(report.engine).toBe('fake/1');
		expect(report.isolation).toBe('fake');
		// Twenty sets, each run twice in one execution, for the check of determinism.
		expect(calls[0]).toEqual([...G2_SEEDS, ...G2_SEEDS]);
		expect(gate(report, 'G4').stats).toMatchObject({ sets: 5 });
		expect(gate(report, 'G5').stats).toMatchObject({
			sets: 8,
			distractors: 1,
			degenerate_seeds: []
		});
		expect(statusAfterRun(report)).toBe('validated');
	});

	it('stops at G1 and skips what depends on it', async () => {
		const calls: number[][] = [];
		const report = await run(template({ solverCode: 'nothing' }), ports({ runCalls: calls }));
		expect(report.overall).toBe('failed');
		expect(report.gates.map((g) => g.status)).toEqual([
			'failed',
			...Array.from({ length: 7 }, () => 'skipped')
		]);
		expect(calls).toEqual([]);
		expect(statusAfterRun(report)).toBe('rejected');
	});

	describe('G2', () => {
		const failing = async (behaviour: Behaviour) =>
			gate(await run(template(), ports(behaviour)), 'G2');

		it('reports an error of the solver with the seed and the message', async () => {
			const g2 = await failing({
				output: (seed) =>
					seed === G2_SEEDS[3] ? new ZeroDivisionError('division by zero') : output(seed)
			});
			expect(g2.status).toBe('failed');
			expect(g2.failures[0]).toMatchObject({
				code: 'run_error',
				seed: G2_SEEDS[3],
				evidence: { type: 'ZeroDivisionError', message: 'division by zero' }
			});
		});

		it('reports a program that does not load', async () => {
			const g2 = await failing({
				batch: {
					status: 'load_error',
					loadError: { type: 'SyntaxError', message: 'bad' },
					results: []
				}
			});
			expect(g2.failures.map((f) => f.code)).toEqual(['load_error']);
		});

		it('reports an execution that ran out of time', async () => {
			const g2 = await failing({ batch: { status: 'timeout', results: [] } });
			expect(g2.failures[0]).toMatchObject({ code: 'timeout' });
		});

		it('reports parameters that are not the declared ones', async () => {
			const g2 = await failing({
				output: (seed) => ({ ...output(seed), params: { s: 3, q: 1 } })
			});
			expect(g2.failures[0]).toMatchObject({
				code: 'params_mismatch',
				evidence: { missing: ['p'], undeclared: ['q'] }
			});
		});

		it('reports a parameter of the wrong type', async () => {
			const g2 = await failing({
				output: (seed) => ({ ...output(seed), params: { s: 'three', p: 2 } })
			});
			expect(g2.failures[0]).toMatchObject({
				code: 'param_type',
				evidence: { s: 'expected an integer' }
			});
		});

		it('reports an answer that is not of the shape of the checker', async () => {
			const g2 = await failing({ output: (seed) => ({ ...output(seed), answer: 7 }) });
			expect(g2.failures[0]).toMatchObject({ code: 'answer_shape', evidence: { answer: 7 } });
		});

		it('reports a distractor that fails', async () => {
			const g2 = await failing({
				output: (seed) => ({
					...output(seed),
					distractors: [{ misconception: 'sign', error: 'NameError: x' }]
				})
			});
			expect(g2.failures[0]).toMatchObject({ code: 'distractor_error' });
		});

		it('reports a result that is not the same for the same seed', async () => {
			let calls = 0;
			const g2 = await failing({
				output: (seed) => ({ ...output(seed), answer: calls++ < 20 ? [1, 2] : [1, 3] })
			});
			expect(g2.failures[0]).toMatchObject({ code: 'not_deterministic' });
		});

		it('keeps the first failures of a kind and counts the rest', async () => {
			const g2 = await failing({ output: () => new Error('boom') });
			expect(g2.failures).toHaveLength(3);
			expect(g2.failures[2]!.evidence).toMatchObject({ further_failures: 17 });
		});

		it('skips G4 and G5 when it fails', async () => {
			const report = await run(template(), ports({ output: () => new Error('boom') }));
			expect(report.gates.map((g) => `${g.id}:${g.status}`)).toEqual([
				'G1:passed',
				'G2:failed',
				'G3:skipped',
				'G4:skipped',
				'G5:skipped',
				'G6:skipped',
				'G7:skipped',
				'G8:passed'
			]);
		});

		it('checks the resolved checker', async () => {
			const spec = { schema_version: 1, primitive: 'number_set', other: { $param: 'missing' } };
			const g2 = gate(await run(template({ checkerSpec: spec }), ports()), 'G2');
			expect(g2.failures[0]).toMatchObject({ code: 'checker_unresolved' });
		});
	});

	describe('G4', () => {
		it('names the form that the checker rejects, with the counterexample', async () => {
			const verifier = {
				async check(spec: CheckerSpec, answer: Json): Promise<CheckOutcome> {
					const reversed = Array.isArray(answer) && answer[0] === 2;
					const outcome = await setVerifier().check(spec, answer);
					return reversed ? { verdict: 'incorrect', reason: 'order', message: null } : outcome;
				}
			};
			const report = await run(template(), ports({}, verifier));
			const g4 = gate(report, 'G4');
			expect(g4.status).toBe('failed');
			expect(g4.failures[0]).toMatchObject({
				code: 'equivalent_form_rejected',
				counterexample: { label: 'reordered', correct: [1, 2], tried: [2, 1], verdict: 'incorrect' }
			});
			expect(gate(report, 'G5').status).toBe('passed');
			expect(report.overall).toBe('failed');
		});

		it('fails when the checker rejects the answer of the solver itself', async () => {
			const verifier = {
				check(): Promise<CheckOutcome> {
					return Promise.resolve({ verdict: 'incorrect', reason: null, message: null });
				}
			};
			const g4 = gate(await run(template(), ports({}, verifier)), 'G4');
			expect(g4.failures[0]).toMatchObject({ code: 'solver_answer_rejected' });
		});
	});

	describe('G5', () => {
		const acceptingSome = (accept: (answer: Json) => boolean) => ({
			async check(spec: CheckerSpec, answer: Json): Promise<CheckOutcome> {
				if (accept(answer)) return { verdict: 'correct', reason: null, message: null };
				return setVerifier().check(spec, answer);
			}
		});

		it('fails when a changed answer is accepted', async () => {
			const g5 = gate(
				await run(
					template(),
					ports(
						{},
						acceptingSome((a) => Array.isArray(a) && a.length === 3)
					)
				),
				'G5'
			);
			expect(g5.failures[0]).toMatchObject({
				code: 'perturbation_accepted',
				counterexample: { label: 'extra_element' }
			});
		});

		it('fails when a distractor is accepted on most sets', async () => {
			const g5 = gate(
				await run(
					template(),
					ports(
						{},
						acceptingSome((a) => JSON.stringify(a) === JSON.stringify([-1, -2]))
					)
				),
				'G5'
			);
			expect(g5.failures[0]).toMatchObject({ code: 'distractor_accepted' });
		});

		it('removes the sets on which a distractor happens to be right, and passes', async () => {
			const degenerate = new Set([G2_SEEDS[1], G2_SEEDS[4]]);
			const behaviour: Behaviour = {
				output: (seed) => ({
					...output(seed),
					distractors: [{ misconception: 'sign', answer: degenerate.has(seed) ? [1, 2] : [-1, -2] }]
				})
			};
			const g5 = gate(await run(template(), ports(behaviour)), 'G5');
			expect(g5.status).toBe('passed');
			expect(g5.stats['degenerate_seeds']).toEqual([G2_SEEDS[1], G2_SEEDS[4]]);
		});

		it('passes without distractors', async () => {
			const g5 = gate(
				await run(
					template({ distractors: null }),
					ports({ output: (seed) => ({ ...output(seed), distractors: [] }) })
				),
				'G5'
			);
			expect(g5).toMatchObject({ status: 'passed', stats: { distractors: 0 } });
		});
	});

	describe('a service that does not answer', () => {
		it('ends the report as an error and not as a failure', async () => {
			const down = ports();
			down.runner.runCases = () =>
				Promise.reject(new GateInfrastructureError('the runner could not be reached'));
			const report = await run(template(), down);
			expect(gate(report, 'G2').status).toBe('error');
			expect(report.overall).toBe('error');
			expect(statusAfterRun(report)).toBeNull();
		});

		it('is an error of G4 when the verifier cannot decide in time', async () => {
			const slow = {
				check(): Promise<CheckOutcome> {
					return Promise.resolve({ verdict: 'inconclusive', reason: 'timeout', message: null });
				}
			};
			const report = await run(template(), ports({}, slow));
			expect(gate(report, 'G4').status).toBe('error');
			expect(report.overall).toBe('error');
		});
	});
});

class ZeroDivisionError extends Error {
	override name = 'ZeroDivisionError';
}
