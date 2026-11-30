import { describe, expect, it } from 'vitest';
import { directionFor, kindOfAnswer, pickPracticeItem, type PracticeCandidate } from './difficulty';
import { clampRung, nextRung, revealsSolution, rungKind } from './hints';

describe('the hint ladder', () => {
	it('climbs one rung at a time and stops at the solution', () => {
		expect(nextRung(0)).toBe(1);
		expect(nextRung(1)).toBe(2);
		expect(nextRung(3)).toBe(4);
		expect(nextRung(4)).toBeNull();
	});

	it('names what each rung gives', () => {
		expect([1, 2, 3, 4].map((rung) => rungKind(rung as 1 | 2 | 3 | 4))).toEqual([
			'concept',
			'method',
			'first_step',
			'solution'
		]);
	});

	it('marks only the top rung as a revealed solution', () => {
		expect([0, 1, 2, 3].some(revealsSolution)).toBe(false);
		expect(revealsSolution(4)).toBe(true);
	});

	it('keeps a stored rung inside the range of the column', () => {
		expect(clampRung(-3)).toBe(0);
		expect(clampRung(9)).toBe(4);
		expect(clampRung('2')).toBe(0);
		expect(clampRung(2.7)).toBe(2);
	});
});

describe('the difficulty of practice', () => {
	it('stays put while there is too little to read', () => {
		expect(directionFor([true, true])).toBe(0);
	});

	it('goes harder above the target range and easier below it', () => {
		expect(directionFor([true, true, true, true, true, true])).toBe(1);
		expect(directionFor([true, false, false, true, false, false])).toBe(-1);
		// Five of six is 83 percent: inside the band.
		expect(directionFor([true, true, false, true, true, true])).toBe(0);
	});

	it('reads only the last attempts', () => {
		const old = Array.from({ length: 20 }, () => false);
		expect(directionFor([...old, true, true, true, true, true, true])).toBe(1);
	});

	it('lets the learner overrule the rate', () => {
		expect(directionFor([false, false, false, false], 'harder')).toBe(1);
		expect(directionFor([true, true, true, true], 'easier')).toBe(-1);
	});
});

describe('picking a practice task', () => {
	const item = (
		itemId: string,
		expectedSeconds: number,
		answerType = 'math',
		seen = false
	): PracticeCandidate => ({ itemId, expectedSeconds, answerType, seen });
	const pool = [item('a', 60), item('b', 120), item('c', 180), item('d', 240), item('e', 300)];

	it('takes the middle task when the rate is in the band', () => {
		expect(pickPracticeItem(pool, { direction: 0 })).toBe('c');
	});

	it('moves toward the longer tasks and the shorter ones', () => {
		expect(pickPracticeItem(pool, { direction: 1 })).toBe('d');
		expect(pickPracticeItem(pool, { direction: -1 })).toBe('b');
	});

	it('prefers a variant the learner has not seen', () => {
		const seen = pool.map((candidate) =>
			candidate.itemId === 'c' ? { ...candidate, seen: true } : candidate
		);
		expect(pickPracticeItem(seen, { direction: 0 })).not.toBe('c');
	});

	it('still serves a seen variant when nothing else is left', () => {
		expect(pickPracticeItem([item('a', 60, 'math', true)], { direction: 0 })).toBe('a');
	});

	it('alternates between conceptual and procedural tasks where both exist', () => {
		const mixed = [item('p', 120, 'math'), item('q', 120, 'choice')];
		expect(pickPracticeItem(mixed, { direction: 0, lastKind: 'procedural' })).toBe('q');
		expect(pickPracticeItem(mixed, { direction: 0, lastKind: 'conceptual' })).toBe('p');
		expect(kindOfAnswer('gaps')).toBe('conceptual');
		expect(kindOfAnswer('code')).toBe('procedural');
	});

	it('has nothing to give from an empty pool, and always the same answer for the same pool', () => {
		expect(pickPracticeItem([], { direction: 0 })).toBeNull();
		expect(pickPracticeItem(pool, { direction: 0 })).toBe(
			pickPracticeItem([...pool].reverse(), { direction: 0 })
		);
	});
});
