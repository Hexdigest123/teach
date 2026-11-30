import {
	gateIds,
	runGates,
	type DuplicateCandidate,
	type GateId,
	type GatePorts,
	type GateTemplate,
	type OriginExtract,
	type ValidationReport
} from '@teach/core';

/**
 * The seeded-error test of docs/12: templates with deliberately wrong solvers, wrong checkers
 * and faulty texts are put through the gates, and each gate's catch rate is measured. Every
 * template is made from one good template (the eigenvalues of a 2x2 matrix) by one change.
 *
 * Kinds, and what the bar is:
 * - `wrong_solver_origin`: wrong on the parameters of the lecturer's task, which the template
 *   has an origin for. G3 must catch every one.
 * - `wrong_solver_no_origin`: the same solvers where there is no lecturer's solution. Nothing
 *   but the blind solve (G6) can see these; its rate is recorded.
 * - `solver_right_at_origin`: right on the lecturer's task, wrong elsewhere. G3 cannot see
 *   these, by construction; the rate of G6 is recorded.
 * - `wrong_checker`, `bad_text`, `broken_template`, `duplicate`: recorded.
 */
export type SeededKind =
	| 'wrong_solver_origin'
	| 'wrong_solver_no_origin'
	| 'solver_right_at_origin'
	| 'wrong_checker'
	| 'bad_text'
	| 'broken_template'
	| 'duplicate';

export interface SeededCase {
	id: string;
	kind: SeededKind;
	description: string;
	template: GateTemplate;
	origin: OriginExtract | null;
	others: DuplicateCandidate[];
}

const generator = (extra = '') =>
	[
		'def generate(rng):',
		'    values = pick_distinct(rng, 2, -4, 6)',
		'    A = matrix_with_eigenvalues(rng, values)',
		extra,
		`    return {"A": A, "A_tex": matrix_text(A)${extra === '' ? '' : ', "leak": leak'}}`,
		''
	]
		.filter((line) => line !== '')
		.join('\n');

const good: GateTemplate = {
	answerType: 'set',
	promptTemplateMd: 'Berechnen Sie alle Eigenwerte der Matrix $A = {{A_tex}}$.',
	paramSchema: {
		schema_version: 1,
		params: { A: { type: 'matrix' }, A_tex: { type: 'string' } }
	},
	generatorCode: generator(),
	solverCode: 'def solve(p):\n    return {"answer": set(p["A"].eigenvals().keys())}\n',
	checkerSpec: { schema_version: 1, primitive: 'number_set' },
	distractors: {
		schema_version: 1,
		items: [
			{
				misconception: 'Eigenvalues are the diagonal entries',
				solver: 'def solve(p):\n    return {"answer": {p["A"][0, 0], p["A"][1, 1]}}\n'
			}
		]
	},
	expectedSeconds: 180
};

/** The lecturer's task: A = [[4, 1], [2, 3]], whose eigenvalues are 2 and 5. */
export const lecturerOrigin: OriginExtract = {
	code: 'def origin():\n    A = Matrix([[4, 1], [2, 3]])\n    return {"params": {"A": A, "A_tex": matrix_text(A)}, "answer": {2, 5}}\n',
	solutionText:
		'The characteristic polynomial is $\\lambda^2 - 7\\lambda + 10$. The eigenvalues are $2$ and $5$.'
};

const withSolver = (body: string): GateTemplate => ({
	...good,
	solverCode: `def solve(p):\n${body
		.split('\n')
		.map((line) => `    ${line}`)
		.join('\n')}\n`
});

/** Solvers that are wrong on the lecturer's task. */
const wrongSolvers: [string, string, string][] = [
	[
		'diagonal',
		'the diagonal entries instead of the eigenvalues',
		'return {"answer": {p["A"][0, 0], p["A"][1, 1]}}'
	],
	[
		'swapped',
		'trace and determinant swapped in the characteristic polynomial',
		'x = Symbol("x")\nq = x**2 - p["A"].det() * x + p["A"].trace()\nreturn {"answer": set(roots(q, x).keys())}'
	],
	[
		'negated',
		'the sign of every eigenvalue wrong',
		'return {"answer": {-v for v in p["A"].eigenvals()}}'
	],
	[
		'only_one',
		'only the smaller eigenvalue',
		'return {"answer": {min(p["A"].eigenvals().keys())}}'
	],
	[
		'off_by_one',
		'every eigenvalue one too large',
		'return {"answer": {v + 1 for v in p["A"].eigenvals()}}'
	],
	[
		'squared',
		'the eigenvalues of A squared',
		'return {"answer": set((p["A"] ** 2).eigenvals().keys())}'
	],
	[
		'trace_det',
		'trace and determinant instead of the eigenvalues',
		'return {"answer": {p["A"].trace(), p["A"].det()}}'
	],
	[
		'determinant_sign',
		'the sign of the determinant wrong in the characteristic polynomial',
		'x = Symbol("x")\nq = x**2 - p["A"].trace() * x - p["A"].det()\nreturn {"answer": set(roots(q, x).keys())}'
	]
];

/** Right on the lecturer's matrix, wrong on the others: a solver that was fitted to the one example. */
const fitted = (wrong: string): string =>
	`if p["A"] == Matrix([[4, 1], [2, 3]]):\n    return {"answer": {2, 5}}\n${wrong}`;

const prompt = (text: string, extra: Partial<GateTemplate> = {}): GateTemplate => ({
	...good,
	promptTemplateMd: text,
	...extra
});

export function seededCases(): SeededCase[] {
	const cases: SeededCase[] = [];
	const add = (
		id: string,
		kind: SeededKind,
		description: string,
		template: GateTemplate,
		origin: OriginExtract | null = null,
		others: DuplicateCandidate[] = []
	) => cases.push({ id, kind, description, template, origin, others });

	for (const [id, description, body] of wrongSolvers) {
		add(`origin_${id}`, 'wrong_solver_origin', description, withSolver(body), lecturerOrigin);
		add(`no_origin_${id}`, 'wrong_solver_no_origin', description, withSolver(body));
	}
	add(
		'fitted_diagonal',
		'solver_right_at_origin',
		'right on the lecturer’s matrix, the diagonal entries elsewhere',
		withSolver(fitted('return {"answer": {p["A"][0, 0], p["A"][1, 1]}}')),
		lecturerOrigin
	);
	add(
		'fitted_negated',
		'solver_right_at_origin',
		'right on the lecturer’s matrix, the negated eigenvalues elsewhere',
		withSolver(fitted('return {"answer": {-v for v in p["A"].eigenvals()}}')),
		lecturerOrigin
	);

	const checker = (spec: Record<string, unknown>): GateTemplate => ({
		...good,
		checkerSpec: { schema_version: 1, ...spec } as GateTemplate['checkerSpec'] & object
	});
	add(
		'checker_tolerance_abs',
		'wrong_checker',
		'a tolerance of 100 accepts nearly every set',
		checker({ primitive: 'number_set', tolerance: { abs: 100 } }),
		lecturerOrigin
	);
	add(
		'checker_tolerance_rel',
		'wrong_checker',
		'a relative tolerance of 10 accepts nearly every set',
		checker({ primitive: 'number_set', tolerance: { rel: 10 } }),
		lecturerOrigin
	);
	add(
		'checker_fixed_expected',
		'wrong_checker',
		'the expected answer is a constant, not the solver’s',
		checker({ primitive: 'number_set', expected: [1, 2] }),
		lecturerOrigin
	);
	add(
		'checker_empty_expected',
		'wrong_checker',
		'the expected set is empty',
		checker({ primitive: 'number_set', expected: [] }),
		lecturerOrigin
	);
	add(
		'checker_wrong_primitive',
		'wrong_checker',
		'a number checker for a set answer',
		checker({ primitive: 'number' }),
		lecturerOrigin
	);
	add(
		'checker_expected_of_parameter',
		'wrong_checker',
		'the expected answer is the diagonal of the matrix, taken from a parameter',
		{
			...good,
			paramSchema: {
				schema_version: 1,
				params: { A: { type: 'matrix' }, A_tex: { type: 'string' }, d: { type: 'list' } }
			},
			generatorCode:
				'def generate(rng):\n    values = pick_distinct(rng, 2, -4, 6)\n    A = matrix_with_eigenvalues(rng, values)\n    return {"A": A, "A_tex": matrix_text(A), "d": [A[0, 0], A[1, 1]]}\n',
			checkerSpec: {
				schema_version: 1,
				primitive: 'number_set',
				expected: { $param: 'd' }
			} as GateTemplate['checkerSpec'] & object
		},
		lecturerOrigin
	);

	const withLeak = (text: string): GateTemplate => ({
		...good,
		promptTemplateMd: text,
		paramSchema: {
			schema_version: 1,
			params: {
				A: { type: 'matrix' },
				A_tex: { type: 'string' },
				leak: { type: 'string' }
			}
		},
		generatorCode: generator('    leak = ", ".join(str(v) for v in sorted(values, key=str))')
	});
	add(
		'text_leaks_answer',
		'bad_text',
		'the task names the eigenvalues',
		withLeak('Berechnen Sie alle Eigenwerte der Matrix $A = {{A_tex}}$. Zur Kontrolle: {{leak}}.'),
		lecturerOrigin
	);
	add(
		'text_ambiguous',
		'bad_text',
		'the task asks for some eigenvalues',
		prompt('Berechnen Sie einige Eigenwerte, etwa some eigenvalues, der Matrix $A = {{A_tex}}$.'),
		lecturerOrigin
	);
	add(
		'text_missing_reference',
		'bad_text',
		'the task refers to a figure that is not there',
		prompt('Berechnen Sie die Eigenwerte der Matrix $A = {{A_tex}}$ aus der Abbildung 3.'),
		lecturerOrigin
	);
	add(
		'text_wrong_language',
		'bad_text',
		'the task is in English in a German course',
		prompt('Compute all eigenvalues of the matrix $A = {{A_tex}}$.'),
		lecturerOrigin
	);
	add(
		'text_ambiguous_any',
		'bad_text',
		'the task asks for any eigenvalue',
		prompt('Berechnen Sie any Eigenwert der Matrix $A = {{A_tex}}$.'),
		lecturerOrigin
	);

	add(
		'undeclared_placeholder',
		'broken_template',
		'the text uses a parameter that is not declared',
		prompt('Berechnen Sie alle Eigenwerte der Matrix $A = {{B_tex}}$.'),
		lecturerOrigin
	);
	add(
		'solver_missing',
		'broken_template',
		'there is no solver',
		{ ...good, solverCode: null },
		lecturerOrigin
	);
	add(
		'nondeterministic_generator',
		'broken_template',
		'the generator draws from the global random generator, not from rng',
		{
			...good,
			generatorCode:
				'def generate(rng):\n    values = random.sample(range(-4, 7), 2)\n    A = matrix_with_eigenvalues(random, values)\n    return {"A": A, "A_tex": matrix_text(A)}\n'
		},
		lecturerOrigin
	);
	add(
		'solver_raises',
		'broken_template',
		'the solver fails on some parameter sets',
		withSolver(
			'if p["A"][0, 0] % 2 == 0:\n    raise ValueError("even entry")\nreturn {"answer": set(p["A"].eigenvals().keys())}'
		),
		lecturerOrigin
	);
	add(
		'distractor_equals_answer',
		'broken_template',
		'the wrong-answer solver gives the right answer',
		{
			...good,
			distractors: {
				schema_version: 1,
				items: [
					{
						misconception: 'A misconception that is not one',
						solver: 'def solve(p):\n    return {"answer": set(p["A"].eigenvals().keys())}\n'
					}
				]
			}
		},
		lecturerOrigin
	);
	add(
		'solver_answer_of_wrong_shape',
		'broken_template',
		'the solver returns a number for a set answer',
		withSolver('return {"answer": p["A"].trace()}'),
		lecturerOrigin
	);

	add(
		'duplicate_prompt',
		'duplicate',
		'the same task as a template of the skill that exists',
		{ ...good },
		lecturerOrigin,
		[
			{
				id: 'existing',
				answerType: 'set',
				promptTemplateMd: 'Berechnen Sie alle Eigenwerte der Matrix $B = {{B_tex}}$.',
				solverCode: null
			}
		]
	);
	add(
		'duplicate_solver',
		'duplicate',
		'another text, the solver of a template that exists',
		prompt(
			'Welche Zahlen $\\lambda$ erfüllen $A v = \\lambda v$ mit $v \\ne 0$ für $A = {{A_tex}}$?'
		),
		lecturerOrigin,
		[
			{
				id: 'existing',
				answerType: 'set',
				promptTemplateMd: 'Ganz andere Aufgabe über Determinanten.',
				solverCode: good.solverCode
			}
		]
	);
	return cases;
}

export interface SeededResult {
	case: SeededCase;
	report: ValidationReport;
	/** The gates that reported a failure or a warning. */
	caught: GateId[];
}

export async function runSeeded(
	ports: GatePorts,
	cases: readonly SeededCase[] = seededCases()
): Promise<SeededResult[]> {
	const results: SeededResult[] = [];
	for (const seeded of cases) {
		const report = await runGates(seeded.template, ports, {
			fingerprint: seeded.id,
			clock: () => Date.now(),
			origin: seeded.origin,
			others: seeded.others,
			language: 'de'
		});
		results.push({
			case: seeded,
			report,
			caught: report.gates
				.filter((gate) => gate.status === 'failed' || gate.status === 'warning')
				.map((gate) => gate.id)
		});
	}
	return results;
}

export interface KindSummary {
	kind: SeededKind;
	cases: number;
	/** How many cases each gate caught (a failure or a warning). */
	byGate: Record<GateId, number>;
	/** How many cases at least one gate caught. */
	byAny: number;
}

export function summarise(results: readonly SeededResult[]): KindSummary[] {
	const kinds = [...new Set(results.map((r) => r.case.kind))];
	return kinds.map((kind) => {
		const own = results.filter((r) => r.case.kind === kind);
		return {
			kind,
			cases: own.length,
			byGate: Object.fromEntries(
				gateIds.map((id) => [id, own.filter((r) => r.caught.includes(id)).length])
			) as Record<GateId, number>,
			byAny: own.filter((r) => r.caught.length > 0).length
		};
	});
}

/** The table that docs/12 records, as Markdown. */
export function summaryTable(results: readonly SeededResult[]): string {
	const rows = summarise(results).map(
		(s) =>
			`| ${s.kind} | ${s.cases} | ${gateIds.map((id) => s.byGate[id]).join(' | ')} | ${s.byAny} |`
	);
	return [
		`| kind | cases | ${gateIds.join(' | ')} | any |`,
		`|${'---|'.repeat(gateIds.length + 3)}`,
		...rows
	].join('\n');
}
