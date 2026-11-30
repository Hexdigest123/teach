/**
 * For every item of the M2 course, an answer that is right and one that is wrong, in the shape
 * the checkers read (what the answer route stores). Tests use them to prove that the course
 * and its checkers agree; they are not part of the course in the database.
 */
const list = (...entries: unknown[]) => ['List', ...entries];
const matrix = (rows: unknown[][]) => ['List', ...rows.map((row) => list(...row))];

export const m2Answers: Record<string, { right: unknown; wrong: unknown }> = {
	'number-integer': { right: 7, wrong: 17 },
	'number-fraction': { right: ['Rational', 11, 12], wrong: ['Rational', 4, 10] },
	'probability-die': { right: ['Rational', 1, 2], wrong: ['Rational', 1, 3] },
	'expression-expand': {
		right: ['Add', ['Power', 'x', 2], ['Multiply', 4, 'x'], 4],
		wrong: ['Add', ['Power', 'x', 2], 4]
	},
	'function-derivative': {
		right: ['Add', ['Sin', 'x'], ['Multiply', 'x', ['Cos', 'x']]],
		wrong: ['Cos', 'x']
	},
	'set-roots': { right: [-2, 2], wrong: [2] },
	'interval-abs': {
		right: [{ lo: -3, hi: 3, lo_closed: true, hi_closed: true }],
		wrong: [{ lo: -3, hi: 3, lo_closed: false, hi_closed: false }]
	},
	'matrix-transpose': {
		right: matrix([
			[1, 3],
			[2, 4]
		]),
		wrong: matrix([
			[1, 2],
			[3, 4]
		])
	},
	'matrix-product': {
		right: matrix([
			[3, 1],
			[6, 4]
		]),
		wrong: matrix([
			[3, 0],
			[0, 2]
		])
	},
	'matrix-invertible': {
		right: matrix([
			[1, 0],
			[0, 1]
		]),
		wrong: matrix([
			[1, 2],
			[2, 4]
		])
	},
	'steps-simplify': {
		right: [
			['Subtract', ['Power', ['Add', 'x', 1], 2], ['Add', ['Power', 'x', 2], 1]],
			[
				'Subtract',
				['Add', ['Power', 'x', 2], ['Multiply', 2, 'x'], 1],
				['Add', ['Power', 'x', 2], 1]
			],
			['Multiply', 2, 'x']
		],
		wrong: [
			['Subtract', ['Power', ['Add', 'x', 1], 2], ['Add', ['Power', 'x', 2], 1]],
			['Multiply', 3, 'x']
		]
	},
	'steps-equation': {
		right: [
			['Equal', ['Add', ['Multiply', 2, 'x'], 3], 11],
			['Equal', ['Multiply', 2, 'x'], 8],
			['Equal', 'x', 4]
		],
		wrong: [
			['Equal', ['Add', ['Multiply', 2, 'x'], 3], 11],
			['Equal', ['Multiply', 2, 'x'], 14],
			['Equal', 'x', 7]
		]
	},
	'choice-derivative': { right: 'b', wrong: 'a' },
	'choice-primes': { right: ['a', 'c'], wrong: ['a', 'b'] },
	'choice-invertible': { right: 'c', wrong: 'b' },
	'ordering-gauss': { right: ['p1', 'p2', 'p3', 'p4'], wrong: ['p2', 'p1', 'p3', 'p4'] },
	'ordering-sizes': { right: ['n1', 'n2', 'n3'], wrong: ['n3', 'n2', 'n1'] },
	'gaps-determinant': { right: ['-2', '5'], wrong: ['2', '5'] },
	'gaps-convex': { right: ['convex', '0'], wrong: ['concave', '0'] },
	'code-square': {
		right: 'def square(x):\n    return x * x\n',
		wrong: 'def square(x):\n    return x + x\n'
	},
	'code-mean': {
		right: 'def mean(xs):\n    return sum(xs) / len(xs)\n',
		wrong: 'def mean(xs):\n    return sum(xs) / (len(xs) + 1)\n'
	}
};
