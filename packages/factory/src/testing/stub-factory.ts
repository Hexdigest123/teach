import type {
	EmbeddingRequest,
	EmbeddingResponse,
	ModelRequest,
	ModelResponse,
	ProviderAdapter
} from '@teach/llm';
import { stubModelAdapter, type StubModelOptions } from '@teach/ingest/testing';

/**
 * A stand-in for the model providers for the item factory, to go with the stub of the
 * ingestion (`@teach/ingest/testing`): it answers the prompts of the factory by keyword rules
 * over the fixture course (linear algebra, 2x2 matrices), in the shape each schema asks for.
 *
 * It is a stub. What it writes is correct because a person wrote it, what it "solves" it solves
 * with a few lines of arithmetic, and what it flags it flags by keywords: the figures taken
 * against it measure the plumbing and the gates, not a model, and are marked so.
 */

interface Message {
	role: string;
	content: string | { type: string; text?: string }[];
}

function textOf(request: ModelRequest): string {
	return (request.messages as Message[])
		.map((m) =>
			typeof m.content === 'string'
				? m.content
				: m.content.map((part) => (part.type === 'text' ? (part.text ?? '') : '')).join('\n')
		)
		.join('\n');
}

const section = (body: string, label: string): string =>
	new RegExp(`<<<DATA ${label}>>>\\n([\\s\\S]*?)\\n<<<END ${label}>>>`).exec(body)?.[1] ?? '';

/** The rows of the first LaTeX pmatrix in a text. */
export function pmatrix(text: string): number[][] | undefined {
	const match = /\\begin\{pmatrix\}([\s\S]*?)\\end\{pmatrix\}/.exec(text);
	if (!match) return undefined;
	return match[1]!
		.split('\\\\')
		.map((row) => row.split('&').map((cell) => Number(cell.trim())))
		.filter((row) => row.length > 0 && row.every((n) => Number.isFinite(n)));
}

const pick = (locale: string, de: string, en: string): string => (locale === 'de' ? de : en);

interface TemplateAnswer {
	answer_type: string;
	target_level: string;
	prompt_template_md: string;
	params: { name: string; type: string }[];
	generator_code: string;
	solver_code: string;
	checker_primitive: string;
	checker_options_json: string;
	distractors: { misconception_id: string; solver_code: string }[];
	hints: string[];
	solution_template_md: string;
	worked_steps: { text_md: string; principle: string }[];
	task_kind: string;
	expected_seconds: number;
}

const matrixParams = [
	{ name: 'A', type: 'matrix' },
	{ name: 'A_tex', type: 'string' }
];

const prefixes: Record<string, [string, string]> = {
	check: ['', ''],
	practice: ['Übung: ', 'Practice: '],
	probe: ['Zum Einstieg, ohne Hilfsmittel: ', 'To start with, without any aids: '],
	worked_example: ['Beispiel zum Durchlesen: ', 'Example to read through first: ']
};

function eigenvalueIds(body: string): string | undefined {
	const lines = section(body, 'misconceptions').split('\n');
	return lines
		.find((line) => /diagonal entries|Diagonaleinträge/i.test(line))
		?.split(':')[0]
		?.trim();
}

/** A skill the stub does not know how to write a solver for: its answer is code, which the factory does not make. */
function unsupported(
	base: Pick<
		TemplateAnswer,
		'target_level' | 'hints' | 'expected_seconds' | 'worked_steps' | 'task_kind'
	>
): TemplateAnswer {
	return {
		...base,
		answer_type: 'code',
		prompt_template_md: '',
		params: [],
		generator_code: '',
		solver_code: '',
		checker_primitive: 'code_io',
		checker_options_json: '{}',
		distractors: [],
		solution_template_md: ''
	};
}

function template(body: string, request: ModelRequest): TemplateAnswer {
	const locale = /German \(de\)/.test(body) ? 'de' : 'en';
	const purpose = /Purpose: (\w+)\./.exec(body)?.[1] ?? 'check';
	const skill = /Skill: ([^(\n]+) \(/.exec(body)?.[1]?.trim() ?? '';
	const [de, en] = prefixes[purpose] ?? ['', ''];
	const prefix = pick(locale, de, en);
	const base = {
		target_level: 'apply',
		hints: [
			pick(
				locale,
				'Überlegen Sie, welches Verfahren das Thema nahelegt.',
				'Think about which method the topic suggests.'
			),
			pick(
				locale,
				'Stellen Sie die Gleichung auf, die die Lösung bestimmt.',
				'Set up the equation that determines the solution.'
			),
			pick(
				locale,
				'Lösen Sie die Gleichung Schritt für Schritt.',
				'Solve the equation step by step.'
			)
		],
		expected_seconds: 180,
		task_kind: 'procedural',
		// A worked example comes in steps, each with its principle; other purposes have none.
		worked_steps:
			purpose === 'worked_example'
				? [
						{
							text_md: pick(
								locale,
								'Wir lesen ab, was gegeben ist und was gesucht wird.',
								'We read off what is given and what is asked for.'
							),
							principle: pick(locale, 'Definition des Begriffs', 'Definition of the concept')
						},
						{
							text_md: pick(
								locale,
								'Wir wenden das Verfahren an und erhalten {{answer}}.',
								'We apply the method and obtain {{answer}}.'
							),
							principle: pick(locale, 'Satz des Verfahrens', 'Theorem behind the method')
						}
					]
				: []
	};
	void request;

	if (/^Powers|^Potenzen/i.test(skill)) return unsupported(base);
	if (/Compute the eigenvalues|Eigenwerte/i.test(skill)) {
		const triangular = purpose === 'probe';
		const worked = purpose === 'worked_example';
		const ids = eigenvalueIds(body);
		return {
			...base,
			answer_type: 'set',
			prompt_template_md: triangular
				? prefix +
					pick(
						locale,
						'Geben Sie die Eigenwerte der oberen Dreiecksmatrix $A = {{A_tex}}$ an.',
						'State the eigenvalues of the upper triangular matrix $A = {{A_tex}}$.'
					)
				: prefix +
					pick(
						locale,
						'Berechnen Sie alle Eigenwerte der Matrix $A = {{A_tex}}$.',
						'Compute all eigenvalues of the matrix $A = {{A_tex}}$.'
					),
			params: matrixParams,
			generator_code: triangular
				? 'def generate(rng):\n    a, b = pick_distinct(rng, 2, -5, 6)\n    c = rng.randint(-3, 3)\n    A = Matrix([[a, c], [0, b]])\n    return {"A": A, "A_tex": matrix_text(A)}\n'
				: 'def generate(rng):\n    values = pick_distinct(rng, 2, -4, 6)\n    A = matrix_with_eigenvalues(rng, values)\n    return {"A": A, "A_tex": matrix_text(A)}\n',
			solver_code: worked
				? 'def solve(p):\n    x = Symbol("x")\n    return {"answer": set(roots(p["A"].charpoly(x).as_expr(), x).keys())}\n'
				: 'def solve(p):\n    return {"answer": set(p["A"].eigenvals().keys())}\n',
			checker_primitive: 'number_set',
			checker_options_json: '{}',
			distractors:
				ids === undefined || triangular
					? []
					: [
							{
								misconception_id: ids,
								solver_code: 'def solve(p):\n    return {"answer": {p["A"][0, 0], p["A"][1, 1]}}\n'
							}
						],
			solution_template_md: pick(
				locale,
				'Die Eigenwerte sind die Nullstellen von $\\det(A - \\lambda I)$. Hier ergeben sie sich zu {{answer}}.',
				'The eigenvalues are the roots of $\\det(A - \\lambda I)$. Here they are {{answer}}.'
			)
		};
	}
	if (/characteristic polynomial|charakteristische/i.test(skill)) {
		return {
			...base,
			answer_type: 'math',
			prompt_template_md:
				prefix +
				pick(
					locale,
					'Bestimmen Sie das charakteristische Polynom $p_A(x) = \\det(xI - A)$ von $A = {{A_tex}}$ als Polynom in $x$.',
					'Determine the characteristic polynomial $p_A(x) = \\det(xI - A)$ of $A = {{A_tex}}$ as a polynomial in $x$.'
				),
			params: matrixParams,
			generator_code:
				'def generate(rng):\n    A = random_matrix(rng, 2, 2, -4, 4)\n    return {"A": A, "A_tex": matrix_text(A)}\n',
			solver_code:
				'def solve(p):\n    x = Symbol("x")\n    return {"answer": p["A"].charpoly(x).as_expr()}\n',
			checker_primitive: 'expression',
			checker_options_json: '{"variables": ["x"]}',
			distractors: [],
			solution_template_md: pick(
				locale,
				'Mit $p_A(x) = x^2 - \\operatorname{tr}(A)\\,x + \\det A$ ergibt sich {{answer}}.',
				'With $p_A(x) = x^2 - \\operatorname{tr}(A)\\,x + \\det A$ we get {{answer}}.'
			)
		};
	}
	if (/diagonalisable|diagonalisierbar/i.test(skill)) {
		const yes = pick(locale, 'A ist diagonalisierbar', 'A is diagonalisable');
		const no = pick(locale, 'A ist nicht diagonalisierbar', 'A is not diagonalisable');
		return {
			...base,
			answer_type: 'choice',
			task_kind: 'conceptual',
			prompt_template_md:
				prefix +
				pick(
					locale,
					'Entscheiden Sie, ob die Matrix $A = {{A_tex}}$ diagonalisierbar ist.',
					'Decide whether the matrix $A = {{A_tex}}$ is diagonalisable.'
				),
			params: [...matrixParams, { name: 'options', type: 'list' }],
			generator_code: [
				'def generate(rng):',
				'    kind = rng.randint(0, 1)',
				'    if kind == 0:',
				'        a, b = pick_distinct(rng, 2, -3, 4)',
				'        A = matrix_with_eigenvalues(rng, [a, b])',
				'    else:',
				'        a = rng.randint(-3, 4)',
				'        P = random_unimodular(rng, 2)',
				'        A = P * Matrix([[a, 1], [0, a]]) * P.inv()',
				`    options, ids = choice_options(rng, [${JSON.stringify(yes)}], [${JSON.stringify(no)}], 2)`,
				'    return {"A": A, "A_tex": matrix_text(A), "options": options}',
				''
			].join('\n'),
			solver_code: [
				'def solve(p):',
				`    want = ${JSON.stringify(yes)} if p["A"].is_diagonalizable() else ${JSON.stringify(no)}`,
				'    return {"answer": [o["id"] for o in p["options"] if o["text_md"] == want][0]}',
				''
			].join('\n'),
			checker_primitive: 'choice',
			checker_options_json: '{}',
			distractors: [],
			solution_template_md: pick(
				locale,
				'Prüfen Sie, ob die Summe der Dimensionen der Eigenräume $2$ ergibt.',
				'Check whether the dimensions of the eigenspaces add up to $2$.'
			)
		};
	}
	return unsupported(base);
}

function origin(body: string) {
	const task = section(body, 'task');
	const solution = section(body, 'lecturer-solution');
	const declared = section(body, 'parameters');
	const matrix = pmatrix(task);
	const none = { can_extract: false, code: '' };
	if (matrix === undefined || !/^A: matrix/m.test(declared)) return none;
	const rows = JSON.stringify(matrix);
	if (/answer type of the template: set/i.test(body)) {
		const numbers = /eigenvalues are \$(-?\d+)\$ and \$(-?\d+)\$/.exec(solution);
		if (!numbers) return none;
		return {
			can_extract: true,
			code: `def origin():\n    A = Matrix(${rows})\n    return {"params": {"A": A, "A_tex": matrix_text(A)}, "answer": {${numbers[1]}, ${numbers[2]}}}\n`
		};
	}
	if (/answer type of the template: math/i.test(body)) {
		const factors = /\((-?\d+) - \\lambda\)\((-?\d+) - \\lambda\)/.exec(solution);
		if (!factors) return none;
		return {
			can_extract: true,
			code: `def origin():\n    A = Matrix(${rows})\n    x = Symbol("x")\n    return {"params": {"A": A, "A_tex": matrix_text(A)}, "answer": (${factors[1]} - x) * (${factors[2]} - x)}\n`
		};
	}
	return none;
}

/** The roots of x^2 - tr x + det as MathJSON numbers, or undefined when they are not rational. */
function rootsOf(m: number[][]): { values: number[]; repeated: boolean } | undefined {
	const [a, b] = m[0]!;
	const [c, d] = m[1]!;
	const trace = a! + d!;
	const det = a! * d! - b! * c!;
	const disc = trace * trace - 4 * det;
	if (disc < 0) return undefined;
	const root = Math.round(Math.sqrt(disc));
	if (root * root !== disc) return undefined;
	const top = [(trace + root) / 2, (trace - root) / 2];
	return { values: [...new Set(top)], repeated: root === 0 };
}

const number = (n: number): unknown => (Number.isInteger(n) ? n : ['Rational', n * 2, 2]);

function blindSolve(request: ModelRequest) {
	const body = textOf(request);
	const task = section(body, 'task');
	const matrix = pmatrix(task);
	const nothing = { answer_json: '', problem: 'The stub cannot solve this task.' };
	if (matrix === undefined) return nothing;
	const [a, b] = matrix[0]!;
	const [c, d] = matrix[1]!;
	const trace = a! + d!;
	const det = a! * d! - b! * c!;
	if (/characteristic|charakteristische/i.test(task))
		return {
			answer_json: JSON.stringify(['Add', ['Power', 'x', 2], ['Multiply', -trace, 'x'], det]),
			problem: ''
		};
	const found = rootsOf(matrix);
	if (found === undefined) return nothing;
	if (/diagonalis/i.test(task)) {
		const scalar = b === 0 && c === 0 && a === d;
		const diagonalisable = !found.repeated || scalar;
		const options = [...task.matchAll(/^([a-z])\) (.*)$/gm)].map((m) => ({
			id: m[1]!,
			text: m[2]!
		}));
		const negative = (text: string) => /nicht|not/i.test(text);
		const chosen = options.find((option) => negative(option.text) !== diagonalisable);
		return chosen ? { answer_json: JSON.stringify(chosen.id), problem: '' } : nothing;
	}
	return { answer_json: JSON.stringify(found.values.map(number)), problem: '' };
}

function reviewText(request: ModelRequest) {
	const body = textOf(request);
	const task = section(body, 'task');
	const german = /Language of the course: de/.test(body);
	const notes: string[] = [];
	const ambiguous =
		/\b(some|any|a suitable|something|irgendeine?|geeignete[rn]?|etwas|einige|manche)\b/i.test(
			task
		);
	if (ambiguous) notes.push('The task does not say which one is meant.');
	const missing =
		/(figure|table|see above|lecture notes|Abbildung|Tabelle|siehe oben|Skript)/i.test(task);
	if (missing) notes.push('The task refers to something that is not in it.');
	const english = /\b(Compute|Determine|Decide|State)\b/.test(task);
	const germanWords = /\b(Berechnen|Bestimmen|Entscheiden|Geben)\b/.test(task);
	const other = german ? english : germanWords;
	if (other) notes.push('The language is not the language of the course.');
	return {
		reveals_answer: false,
		ambiguous,
		other_notation: other,
		missing_reference: missing,
		notes: notes.join(' ')
	};
}

export interface StubFactoryOptions extends StubModelOptions {
	/** Calls made, by prompt schema name. */
	calls?: Map<string, number>;
	/** The text of every request that the factory prompts got, to see what a model was shown. */
	seen?: string[];
}

/** The adapter to give `createGateway({ adapterFor })`: factory prompts here, the ingestion prompts to the stub of the ingestion. */
export function stubFactoryAdapter(options: StubFactoryOptions = {}): ProviderAdapter {
	const ingest = stubModelAdapter(options);
	return {
		kind: 'openai_compatible',
		complete(request): Promise<ModelResponse> {
			const name = (request.jsonSchema?.name ?? '').replace(/[.-]/g, '_');
			if (!name.startsWith('factory_')) return ingest.complete(request);
			options.calls?.set(name, (options.calls.get(name) ?? 0) + 1);
			const body = textOf(request);
			options.seen?.push(body);
			const value =
				name === 'factory_template'
					? template(body, request)
					: name === 'factory_origin'
						? origin(body)
						: name === 'factory_blind_solve'
							? blindSolve(request)
							: reviewText(request);
			return Promise.resolve({
				text: JSON.stringify(value),
				usage: { inputTokens: 100, outputTokens: 50 },
				finishReason: 'stop'
			});
		},
		stream: ingest.stream.bind(ingest),
		embed(request: EmbeddingRequest): Promise<EmbeddingResponse> {
			return ingest.embed!(request);
		}
	};
}
