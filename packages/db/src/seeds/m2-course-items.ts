import type { AnswerType, CheckerSpec, ItemChoices, ItemTests } from '@teach/core';

/** One task of the hand-written course of M2, as authored. */
export interface SeedItem {
	/** Stable name, also the variant key. */
	key: string;
	skill: 'arithmetic' | 'algebra' | 'matrices' | 'sets' | 'python';
	answerType: AnswerType;
	promptMd: string;
	checkerSpec: CheckerSpec;
	referenceSolutionMd: string;
	expectedSeconds: number;
	choices?: ItemChoices;
	tests?: ItemTests;
}

const list = (...entries: unknown[]) => ['List', ...entries];
const matrix = (rows: unknown[][]) => ['List', ...rows.map((row) => list(...row))];
const v1 = { schema_version: 1 } as const;

const opts = (...texts: string[]) =>
	texts.map((textMd, index) => ({ id: String.fromCharCode(97 + index), text_md: textMd }));

/**
 * About twenty items over every answer type. The answers are exact; the reference solutions
 * are short. Gaps are written into the prompt as `[[id]]`.
 */
export const m2Items: SeedItem[] = [
	{
		key: 'number-integer',
		skill: 'arithmetic',
		answerType: 'math',
		promptMd: 'Compute $3 \\cdot 4 - 5$.',
		checkerSpec: { ...v1, primitive: 'number', expected: 7 },
		referenceSolutionMd: 'Multiplication comes first: $3 \\cdot 4 = 12$, and $12 - 5 = 7$.',
		expectedSeconds: 30
	},
	{
		key: 'number-fraction',
		skill: 'arithmetic',
		answerType: 'math',
		promptMd: 'Compute $\\frac{3}{4} + \\frac{1}{6}$ and give the result as one fraction.',
		checkerSpec: { ...v1, primitive: 'number', expected: ['Rational', 11, 12], form: 'fraction' },
		referenceSolutionMd:
			'The common denominator is $12$: $\\frac{9}{12} + \\frac{2}{12} = \\frac{11}{12}$.',
		expectedSeconds: 60
	},
	{
		key: 'probability-die',
		skill: 'arithmetic',
		answerType: 'math',
		promptMd: 'A fair die is rolled once. What is the probability of an even number?',
		checkerSpec: { ...v1, primitive: 'probability', expected: ['Rational', 1, 2] },
		referenceSolutionMd: 'Three of the six faces are even: $\\frac{3}{6} = \\frac{1}{2}$.',
		expectedSeconds: 45
	},
	{
		key: 'expression-expand',
		skill: 'algebra',
		answerType: 'math',
		promptMd: 'Expand $(x+2)^2$.',
		checkerSpec: {
			...v1,
			primitive: 'expression',
			expected: ['Add', ['Power', 'x', 2], ['Multiply', 4, 'x'], 4],
			variables: ['x']
		},
		referenceSolutionMd: '$(x+2)^2 = x^2 + 2 \\cdot 2x + 4 = x^2 + 4x + 4$.',
		expectedSeconds: 60
	},
	{
		key: 'function-derivative',
		skill: 'algebra',
		answerType: 'math',
		promptMd: 'Differentiate $f(x) = x \\sin(x)$.',
		checkerSpec: {
			...v1,
			primitive: 'function',
			expected: ['Add', ['Sin', 'x'], ['Multiply', 'x', ['Cos', 'x']]],
			variables: ['x']
		},
		referenceSolutionMd: "Product rule: $f'(x) = \\sin(x) + x \\cos(x)$.",
		expectedSeconds: 90
	},
	{
		key: 'set-roots',
		skill: 'sets',
		answerType: 'set',
		promptMd: 'Solve $x^2 = 4$. Give the solution set.',
		checkerSpec: { ...v1, primitive: 'number_set', expected: [2, -2] },
		referenceSolutionMd: '$x = 2$ or $x = -2$, so the solution set is $\\{-2, 2\\}$.',
		expectedSeconds: 60
	},
	{
		key: 'interval-abs',
		skill: 'sets',
		answerType: 'set',
		promptMd: 'Solve $|x| \\le 3$. Give the solution as an interval.',
		checkerSpec: {
			...v1,
			primitive: 'interval',
			expected: [{ lo: -3, hi: 3, lo_closed: true, hi_closed: true }]
		},
		referenceSolutionMd: '$|x| \\le 3$ means $-3 \\le x \\le 3$, so $[-3, 3]$.',
		expectedSeconds: 60
	},
	{
		key: 'matrix-transpose',
		skill: 'matrices',
		answerType: 'matrix',
		promptMd: 'Give the transpose of $A = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}$.',
		checkerSpec: {
			...v1,
			primitive: 'matrix',
			expected: matrix([
				[1, 3],
				[2, 4]
			]) as never
		},
		referenceSolutionMd:
			'Rows become columns: $A^T = \\begin{pmatrix} 1 & 3 \\\\ 2 & 4 \\end{pmatrix}$.',
		expectedSeconds: 60,
		choices: { schema_version: 1, rows: 2, cols: 2 }
	},
	{
		key: 'matrix-product',
		skill: 'matrices',
		answerType: 'matrix',
		promptMd:
			'Compute $AB$ for $A = \\begin{pmatrix} 1 & 0 \\\\ 2 & 1 \\end{pmatrix}$ and $B = \\begin{pmatrix} 3 & 1 \\\\ 0 & 2 \\end{pmatrix}$.',
		checkerSpec: {
			...v1,
			primitive: 'matrix',
			expected: matrix([
				[3, 1],
				[6, 4]
			]) as never
		},
		referenceSolutionMd: 'Row by column: $AB = \\begin{pmatrix} 3 & 1 \\\\ 6 & 4 \\end{pmatrix}$.',
		expectedSeconds: 120,
		choices: { schema_version: 1, rows: 2, cols: 2 }
	},
	{
		key: 'matrix-invertible',
		skill: 'matrices',
		answerType: 'matrix',
		promptMd: 'Enter any invertible $2 \\times 2$ matrix.',
		checkerSpec: { ...v1, primitive: 'property', predicate: 'invertible', shape: [2, 2] },
		referenceSolutionMd:
			'A matrix is invertible when its determinant is not zero. The identity matrix is one example.',
		expectedSeconds: 45,
		choices: { schema_version: 1, rows: 2, cols: 2 }
	},
	{
		key: 'steps-simplify',
		skill: 'algebra',
		answerType: 'steps',
		promptMd: 'Simplify $(x+1)^2 - (x^2+1)$. Write each step on its own line.',
		checkerSpec: {
			...v1,
			primitive: 'steps',
			kind: 'expression',
			expected: ['Multiply', 2, 'x']
		},
		referenceSolutionMd: '$(x+1)^2 - (x^2+1) = x^2 + 2x + 1 - x^2 - 1 = 2x$.',
		expectedSeconds: 120
	},
	{
		key: 'steps-equation',
		skill: 'algebra',
		answerType: 'steps',
		promptMd: 'Solve $2x + 3 = 11$ step by step.',
		checkerSpec: {
			...v1,
			primitive: 'steps',
			kind: 'equation',
			expected: ['Equal', 'x', 4]
		},
		referenceSolutionMd: '$2x + 3 = 11$, so $2x = 8$ and $x = 4$.',
		expectedSeconds: 120
	},
	{
		key: 'choice-derivative',
		skill: 'algebra',
		answerType: 'choice',
		promptMd: 'Which function is its own derivative?',
		checkerSpec: { ...v1, primitive: 'choice', expected: 'b' },
		choices: {
			schema_version: 1,
			multiple: false,
			options: opts('$\\sin x$', '$e^x$', '$x^2$', '$\\ln x$')
		},
		referenceSolutionMd: '$\\frac{d}{dx} e^x = e^x$. None of the others reproduces itself.',
		expectedSeconds: 30
	},
	{
		key: 'choice-primes',
		skill: 'arithmetic',
		answerType: 'choice',
		promptMd: 'Which of these numbers are prime? Choose all.',
		checkerSpec: { ...v1, primitive: 'choice', expected: ['a', 'c'] },
		choices: { schema_version: 1, multiple: true, options: opts('$13$', '$15$', '$17$', '$21$') },
		referenceSolutionMd:
			'$15 = 3 \\cdot 5$ and $21 = 3 \\cdot 7$. Only $13$ and $17$ have no other divisors.',
		expectedSeconds: 45
	},
	{
		key: 'choice-invertible',
		skill: 'matrices',
		answerType: 'choice',
		promptMd: 'A square matrix $A$ is invertible exactly when',
		checkerSpec: { ...v1, primitive: 'choice', expected: 'c' },
		choices: {
			schema_version: 1,
			multiple: false,
			options: opts(
				'$\\operatorname{tr}(A) = 0$',
				'$A = A^T$',
				'$\\det(A) \\ne 0$',
				'all entries are positive'
			)
		},
		referenceSolutionMd: 'The determinant is nonzero exactly when the columns are independent.',
		expectedSeconds: 30
	},
	{
		key: 'ordering-gauss',
		skill: 'matrices',
		answerType: 'ordering',
		promptMd: 'Put the steps of solving a linear system by elimination in order.',
		checkerSpec: { ...v1, primitive: 'ordering', expected: ['p1', 'p2', 'p3', 'p4'] },
		choices: {
			schema_version: 1,
			pieces: [
				{ id: 'p3', text_md: 'Reduce to row echelon form' },
				{ id: 'p1', text_md: 'Write the augmented matrix' },
				{ id: 'p4', text_md: 'Back-substitute from the last row' },
				{ id: 'p2', text_md: 'Choose the first pivot' }
			]
		},
		referenceSolutionMd: 'Write the matrix, pick a pivot, reduce, then substitute back.',
		expectedSeconds: 60
	},
	{
		key: 'ordering-sizes',
		skill: 'arithmetic',
		answerType: 'ordering',
		promptMd: 'Order the numbers from smallest to largest.',
		checkerSpec: { ...v1, primitive: 'ordering', expected: ['n1', 'n2', 'n3'] },
		choices: {
			schema_version: 1,
			pieces: [
				{ id: 'n3', text_md: '$\\frac{3}{4}$' },
				{ id: 'n1', text_md: '$\\frac{1}{3}$' },
				{ id: 'n2', text_md: '$0.5$' }
			]
		},
		referenceSolutionMd: '$\\frac{1}{3} \\approx 0.33 < 0.5 < 0.75 = \\frac{3}{4}$.',
		expectedSeconds: 30
	},
	{
		key: 'gaps-determinant',
		skill: 'matrices',
		answerType: 'gaps',
		promptMd:
			'For the matrix with rows (1, 2) and (3, 4), the determinant is [[det]] and the trace is [[tr]].',
		checkerSpec: { ...v1, primitive: 'gaps', expected: ['-2', '5'] },
		choices: { schema_version: 1, gaps: [{ id: 'det' }, { id: 'tr' }] },
		referenceSolutionMd: '$\\det = 1 \\cdot 4 - 2 \\cdot 3 = -2$ and the trace is $1 + 4 = 5$.',
		expectedSeconds: 60
	},
	{
		key: 'gaps-convex',
		skill: 'algebra',
		answerType: 'gaps',
		promptMd:
			'The function $x^2$ is [[shape]] on the real numbers, and its minimum is at $x =$ [[argmin]].',
		checkerSpec: { ...v1, primitive: 'gaps', expected: ['convex', '0'] },
		choices: {
			schema_version: 1,
			gaps: [
				{
					id: 'shape',
					options: opts('convex', 'concave').map((o) => ({ id: o.text_md, text_md: o.text_md }))
				},
				{ id: 'argmin' }
			]
		},
		referenceSolutionMd:
			'The second derivative is $2 > 0$, so it is convex, with its minimum at $0$.',
		expectedSeconds: 45
	},
	{
		key: 'code-square',
		skill: 'python',
		answerType: 'code',
		promptMd: 'Write a function `square(x)` that returns $x^2$.',
		checkerSpec: { ...v1, primitive: 'code_io', expected: [0, 1, 49, 100, 2.25] },
		tests: {
			schema_version: 1,
			language: 'python',
			entry_points: ['square'],
			starter_code: 'def square(x):\n    pass\n',
			visible: [
				{ name: 'square(3)', input: [3], output: 9 },
				{ name: 'square(-2)', input: [-2], output: 4 }
			],
			hidden: [
				{ input: [0], output: 0 },
				{ input: [1], output: 1 },
				{ input: [7], output: 49 },
				{ input: [-10], output: 100 },
				{ input: [1.5], output: 2.25 }
			]
		},
		referenceSolutionMd: '```python\ndef square(x):\n    return x * x\n```',
		expectedSeconds: 90
	},
	{
		key: 'code-mean',
		skill: 'python',
		answerType: 'code',
		promptMd:
			'Write a function `mean(xs)` that returns the arithmetic mean of a non-empty list of numbers.',
		checkerSpec: {
			...v1,
			primitive: 'code_io',
			expected: [2, 5, 0.5, 4.5],
			tolerance: { abs: 1e-9 }
		},
		tests: {
			schema_version: 1,
			language: 'python',
			entry_points: ['mean'],
			starter_code: 'def mean(xs):\n    pass\n',
			visible: [{ name: 'mean([1, 2, 3])', input: [[1, 2, 3]], output: 2 }],
			hidden: [
				{ input: [[1, 2, 3]], output: 2 },
				{ input: [[5]], output: 5 },
				{ input: [[0, 1]], output: 0.5 },
				{ input: [[4, 5, 4, 5]], output: 4.5 }
			]
		},
		referenceSolutionMd: '```python\ndef mean(xs):\n    return sum(xs) / len(xs)\n```',
		expectedSeconds: 120
	}
];

export const m2Skills: Record<SeedItem['skill'], string> = {
	arithmetic: 'Arithmetic and probability',
	algebra: 'Algebra and derivatives',
	matrices: 'Matrices and linear systems',
	sets: 'Solution sets',
	python: 'Python functions'
};

/** The shape the answer inputs of the checks above are tried with in the tests. */
export const itemCount = m2Items.length;
export type { ItemTests };
