import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { Float, Opaque, Tuple, WireError, fromWire, isWire, toWire, type Plain } from './wire';

describe('toWire and fromWire', () => {
	it('keeps big integers exact', () => {
		const big = 2n ** 200n + 1n;
		expect(toWire(big)).toEqual({ int: big.toString() });
		expect(fromWire(toWire(big))).toBe(big);
	});

	it('sends safe integers as int and refuses other numbers', () => {
		expect(toWire(7)).toEqual({ int: '7' });
		expect(() => toWire(1.5)).toThrow(WireError);
		expect(() => toWire(Number.MAX_SAFE_INTEGER + 2)).toThrow(WireError);
	});

	it('round-trips special floats', () => {
		expect(toWire(new Float(Infinity))).toEqual({ float: 'inf' });
		expect(fromWire({ float: 'nan' })).toEqual(new Float(NaN));
		expect(Object.is((fromWire(toWire(new Float(-0))) as Float).value, -0)).toBe(true);
		expect(fromWire({ float: '1e+16' })).toEqual(new Float(1e16));
	});

	it('round-trips containers', () => {
		const value: Plain = [
			1n,
			'a',
			null,
			true,
			new Tuple([2n, new Float(0.5)]),
			new Map<Plain, Plain>([['k', [3n]]]),
			new Set<Plain>([1n, 2n]),
			new Uint8Array([0, 255])
		];
		const wire = JSON.parse(JSON.stringify(toWire(value))) as ReturnType<typeof toWire>;
		expect(fromWire(wire)).toEqual(value);
	});

	it('reads an opaque object as data and refuses to send one', () => {
		const back = fromWire({ object: { type: 'Fraction', repr: 'Fraction(1, 3)' } });
		expect(back).toEqual(new Opaque('Fraction', 'Fraction(1, 3)'));
		expect(() => toWire(back)).toThrow(WireError);
	});

	it('keeps bool and int apart', () => {
		expect(toWire(true)).toBe(true);
		expect(toWire(1)).toEqual({ int: '1' });
	});

	it('round-trips any integer list and string (property)', () => {
		fc.assert(
			fc.property(
				fc.array(fc.bigInt({ min: -(2n ** 80n), max: 2n ** 80n })),
				fc.string(),
				(ints, text) => {
					const value: Plain = [ints, text];
					expect(
						fromWire(JSON.parse(JSON.stringify(toWire(value))) as ReturnType<typeof toWire>)
					).toEqual(value);
				}
			)
		);
	});
});

describe('isWire', () => {
	it('accepts what the runner sends', () => {
		expect(isWire({ list: [{ int: '1' }, { dict: [['a', { float: '1.5' }]] }] })).toBe(true);
		expect(isWire(null)).toBe(true);
	});

	it.each([
		{ int: 5 },
		{ int: 'x' },
		{ nope: 1 },
		{ int: '1', extra: 2 },
		[1],
		3,
		{ list: [3] },
		{ dict: [['a']] },
		{ object: { type: 'X' } }
	])('rejects %j', (bad) => {
		expect(isWire(bad)).toBe(false);
	});

	it('rejects absurd nesting', () => {
		let deep: unknown = { int: '1' };
		for (let i = 0; i < 100; i++) deep = { list: [deep] };
		expect(isWire(deep)).toBe(false);
	});
});
