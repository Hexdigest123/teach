import { describe, expect, it } from 'vitest';
import { answerSchemas, isPrimitive, mj, parseAnswer, primitives } from './index';

const valid: Record<string, unknown> = {
	number: ['Divide', 1, 3],
	probability: 0.25,
	expression: ['Add', ['Power', 'x', 2], 1],
	function: ['Which', ['Less', 'x', 0], ['Negate', 'x'], 'True', 'x'],
	number_set: [1, ['Rational', 3, 2]],
	expression_set: [['Add', 'x', 1], 'y'],
	interval: [{ lo: 0, hi: 'PositiveInfinity', lo_closed: true }],
	matrix: mj.matrix([
		[1, 2],
		['x', 4]
	]),
	span: [mj.vector(1, 0), mj.vector(0, 'x')],
	basis: [mj.vector(1, 0)],
	eigenpairs: [{ value: 2, vectors: [mj.vector(1, 1)] }],
	factorisation: [mj.matrix([[1]]), mj.matrix([[2]])],
	property: mj.matrix([[1, 0]]),
	distribution: { family: 'normal', params: { mean: 0, sd: 2 } },
	gradient: mj.vector(['Multiply', 2, 'x'], 1),
	steps: [['Equal', 'x', 1]],
	choice: ['a', 'c'],
	ordering: ['p1', 'p2'],
	gaps: ['injective', 2],
	code_io: [3, [1.5, 2], { a: 'x' }, null]
};

const invalid: Record<string, unknown> = {
	number: { evil: true },
	probability: [{ unknown: 1 }],
	expression: null,
	function: true,
	number_set: 'x',
	expression_set: [[{ bad: 1 }]],
	interval: [],
	matrix: undefined,
	span: [null],
	basis: 3,
	eigenpairs: [],
	factorisation: [],
	property: { x: 1 },
	distribution: { family: 'cauchy', params: {} },
	gradient: { a: 1 },
	steps: [],
	choice: { id: 'a' },
	ordering: [['a']],
	gaps: [{ a: 1 }],
	code_io: 'text'
};

describe('answer schemas', () => {
	it('has a schema for every primitive of the verifier', () => {
		expect(primitives.toSorted()).toEqual(Object.keys(valid).toSorted());
		expect(Object.keys(invalid).toSorted()).toEqual(primitives.toSorted());
	});

	it.each(Object.entries(valid))('accepts a typical %s answer', (name, answer) => {
		expect(parseAnswer(name as never, answer).success).toBe(true);
	});

	it.each(Object.entries(invalid))('rejects a malformed %s answer', (name, answer) => {
		expect(parseAnswer(name as never, answer).success).toBe(false);
	});

	it('does not accept operators as objects or functions', () => {
		expect(answerSchemas.expression.safeParse({ fn: [] }).success).toBe(false);
		expect(answerSchemas.expression.safeParse({ num: 1 }).success).toBe(false);
		expect(answerSchemas.expression.safeParse({ __proto__: 1, num: '1', extra: 1 }).success).toBe(
			false
		);
	});

	it('knows its own names', () => {
		expect(isPrimitive('matrix')).toBe(true);
		expect(isPrimitive('constructor')).toBe(false);
		expect(isPrimitive('set_equal')).toBe(false);
	});

	it('builds vectors and matrices with the explicit List head', () => {
		expect(mj.vector('x', 'y')).toEqual(['List', 'x', 'y']);
		expect(mj.matrix([[1, 2]])).toEqual(['List', ['List', 1, 2]]);
	});
});
