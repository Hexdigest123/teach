import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { randomInt, seededRandom, shuffled } from './random';

const seed = fc.integer();

function take(count: number, seedValue: number): number[] {
	const random = seededRandom(seedValue);
	return Array.from({ length: count }, () => random.next());
}

describe('seededRandom', () => {
	it('keeps its sequence: a change here would change every replay', () => {
		expect(take(3, 1)).toEqual([0.6270739405881613, 0.002735721180215478, 0.5274470399599522]);
	});

	it('yields the same sequence for the same seed', () => {
		fc.assert(
			fc.property(seed, (value) => {
				expect(take(20, value)).toEqual(take(20, value));
			})
		);
	});

	it('stays at or above 0 and below 1', () => {
		fc.assert(
			fc.property(seed, (value) => {
				for (const number of take(50, value)) {
					expect(number).toBeGreaterThanOrEqual(0);
					expect(number).toBeLessThan(1);
				}
			})
		);
	});
});

describe('randomInt', () => {
	it('stays at or above 0 and below the bound', () => {
		fc.assert(
			fc.property(seed, fc.integer({ min: 1, max: 1_000_000 }), (value, bound) => {
				const number = randomInt(seededRandom(value), bound);
				expect(Number.isInteger(number)).toBe(true);
				expect(number).toBeGreaterThanOrEqual(0);
				expect(number).toBeLessThan(bound);
			})
		);
	});

	it('reaches every value below a small bound', () => {
		const random = seededRandom(7);
		const seen = new Set(Array.from({ length: 200 }, () => randomInt(random, 4)));
		expect([...seen].sort()).toEqual([0, 1, 2, 3]);
	});

	it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('refuses the bound %s', (bound) => {
		expect(() => randomInt(seededRandom(1), bound)).toThrow(RangeError);
	});
});

describe('shuffled', () => {
	it('keeps its order for a seed: a change here would change every replay', () => {
		expect(shuffled(seededRandom(42), [1, 2, 3, 4, 5, 6, 7, 8])).toEqual([3, 8, 2, 1, 7, 6, 4, 5]);
	});

	it('returns the same items, each as often as before', () => {
		fc.assert(
			fc.property(seed, fc.array(fc.integer()), (value, items) => {
				const result = shuffled(seededRandom(value), items);
				const ascending = (a: number, b: number) => a - b;
				expect(result.toSorted(ascending)).toEqual(items.toSorted(ascending));
			})
		);
	});

	it('leaves its input as it was', () => {
		fc.assert(
			fc.property(seed, fc.array(fc.integer()), (value, items) => {
				const before = [...items];
				shuffled(seededRandom(value), items);
				expect(items).toEqual(before);
			})
		);
	});
});
