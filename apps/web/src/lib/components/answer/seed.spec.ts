import { describe, expect, it } from 'vitest';
import { seedChoice, seedCode, seedGaps, seedMath, seedMatrix, seedOrder, seedSteps } from './seed';

describe('reading a saved answer back into its input', () => {
	it('restores a formula, a matrix and a derivation', () => {
		const formula = { latex: 'x+1', json: ['Add', 'x', 1] };
		expect(seedMath(formula)).toEqual(formula);
		expect(seedMath('x')).toBeNull();
		expect(seedMatrix({ cells: [[formula, formula]] })?.cells[0]).toHaveLength(2);
		expect(seedMatrix({ cells: [] })).toBeUndefined();
		expect(seedSteps({ steps: [{ math: formula, note: 'n' }, { math: null }] })?.steps).toEqual([
			{ math: formula, note: 'n' },
			{ math: { latex: '', json: null }, note: '' }
		]);
	});

	it('keeps an order only when it names every piece once', () => {
		expect(seedOrder(['b', 'a'], ['a', 'b'])).toEqual(['b', 'a']);
		expect(seedOrder(['a', 'a'], ['a', 'b'])).toBeNull();
		expect(seedOrder(['a', 'c'], ['a', 'b'])).toBeNull();
		expect(seedOrder('ab', ['a', 'b'])).toBeNull();
	});

	it('ignores values of another shape', () => {
		expect(seedChoice(['a', 3])).toEqual([]);
		expect(seedGaps({ g1: 'x', g2: 4 })).toEqual({ g1: 'x' });
		expect(seedCode(null)).toBeNull();
		expect(seedCode('print(1)')).toBe('print(1)');
	});
});
