import { describe, expect, it } from 'vitest';
import { answerPrimitive, checkerSpecSchema, primitives } from './index';

const examples = [
	{ primitive: 'number', expected: ['Rational', 1, 3], tolerance: { abs: 0.01 }, form: 'fraction' },
	{ primitive: 'probability', expected: 0.5 },
	{ primitive: 'expression', expected: 'x', assumptions: { x: ['positive'] }, form: 'expanded' },
	{ primitive: 'function', expected: 'x', domain: { x: [0, 1] } },
	{ primitive: 'number_set', expected: [1, 2] },
	{ primitive: 'expression_set', expected: ['x'] },
	{ primitive: 'set_equal', element: 'number', expected: [1], tolerance: 'exact' },
	{ primitive: 'interval', expected: [{ lo: 0, hi: 1 }] },
	{ primitive: 'matrix', expected: [[1, 2]] },
	{ primitive: 'span', expected: [[1, 0]] },
	{ primitive: 'basis', target: [[1, 0]] },
	{
		primitive: 'eigenpairs',
		matrix: [
			[1, 0],
			[0, 1]
		],
		complete: false
	},
	{ primitive: 'factorisation', target: [[1]], factors: ['invertible', null, 'diagonal'] },
	{ primitive: 'property', predicate: 'positive_semidefinite', shape: [2, 2] },
	{ primitive: 'distribution', expected: { family: 'normal', params: { mean: 0, variance: 1 } } },
	{ primitive: 'gradient', function: ['Sin', 'x'], variables: ['x'], shape: 'hessian' },
	{ primitive: 'steps', kind: 'equation', expected: 3 },
	{ primitive: 'choice', expected: ['a'], partial: 'proportional' },
	{ primitive: 'ordering', expected: ['a', 'b'] },
	{ primitive: 'gaps', expected: ['a', ['b', 'c']], case_sensitive: true },
	{ primitive: 'code_io', expected: [1, [2, 3]], tolerance: { abs: 1e-6 } }
];

describe('checker specifications', () => {
	it('covers every primitive', () => {
		const named = new Set(examples.map((example) => answerPrimitive(example as never)));
		expect([...named].toSorted()).toEqual(primitives.toSorted());
	});

	it.each(examples)('accepts the $primitive example', (example) => {
		expect(checkerSpecSchema.safeParse(example).success).toBe(true);
	});

	it.each([
		{ primitive: 'nothing', expected: 1 },
		{ primitive: 'number' },
		{ primitive: 'number', expected: 1, tolerance: { abs: 0 } },
		{ primitive: 'number', expected: 1, extra: true },
		{ primitive: 'expression', expected: 'x', assumptions: { x: ['sorcerous'] } },
		{ primitive: 'property', predicate: 'is_cool' },
		{ primitive: 'factorisation', target: [[1]], factors: [] },
		{ primitive: 'code_io', expected: [] }
	])('rejects %j', (example) => {
		expect(checkerSpecSchema.safeParse(example).success).toBe(false);
	});

	it('maps set_equal to the answer type of its element', () => {
		expect(answerPrimitive({ primitive: 'set_equal', element: 'number' })).toBe('number_set');
		expect(answerPrimitive({ primitive: 'set_equal', element: 'expression' })).toBe(
			'expression_set'
		);
	});
});
