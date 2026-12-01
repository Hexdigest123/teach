import type { ServerItem } from '@teach/core';
import { describe, expect, it } from 'vitest';
import { fitsLayout } from './commands/seed-snapshot';

const item = (answerType: string, expected: unknown, choices: unknown = null) =>
	({
		answerType,
		choices,
		key: { checkerSpec: { schema_version: 1, primitive: answerType, expected } }
	}) as unknown as ServerItem;

const options = { options: [{ id: 'a' }, { id: 'b' }] };
const several = { ...options, multiple: true };
const pieces = { pieces: [{ id: 'x' }, { id: 'y' }] };
const gaps = { gaps: [{ id: 'g1' }, { id: 'g2' }] };

describe('an item a seeded learner can answer', () => {
	it('names one of its options, lists every piece once, fills every gap', () => {
		expect(fitsLayout(item('choice', 'b', options))).toBe(true);
		expect(fitsLayout(item('choice', ['a', 'b'], several))).toBe(true);
		expect(fitsLayout(item('ordering', ['y', 'x'], pieces))).toBe(true);
		expect(fitsLayout(item('gaps', ['eins', 'zwei'], gaps))).toBe(true);
		expect(fitsLayout(item('math', ['Rational', 1, 2]))).toBe(true);
		expect(fitsLayout(item('set', ['a']))).toBe(true);
		expect(fitsLayout(item('steps', null))).toBe(true);
	});

	it('is not one whose expected answer does not fit what the task shows', () => {
		expect(fitsLayout(item('choice', 'c', options))).toBe(false);
		expect(fitsLayout(item('choice', [], several))).toBe(false);
		expect(fitsLayout(item('choice', ['a', 'b'], options))).toBe(false);
		expect(fitsLayout(item('choice', ['a'], options))).toBe(false);
		expect(fitsLayout(item('ordering', ['x', 'x'], pieces))).toBe(false);
		expect(fitsLayout(item('ordering', ['x'], pieces))).toBe(false);
		expect(fitsLayout(item('gaps', [], gaps))).toBe(false);
		expect(fitsLayout(item('gaps', {}, gaps))).toBe(false);
		expect(fitsLayout(item('gaps', ['eins', ' '], gaps))).toBe(false);
		expect(fitsLayout(item('math', null))).toBe(false);
		expect(fitsLayout(item('set', []))).toBe(false);
	});
});
