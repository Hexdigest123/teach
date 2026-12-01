import { describe, expect, it } from 'vitest';
import { POLICY_V1, POLICY_V2 } from '@teach/core';
import {
	bandOf,
	directionFor,
	empiricalSuccess,
	kindOfAnswer,
	kindOfTask,
	learnerOffset,
	pickPracticeItem,
	type PracticeCandidate
} from './difficulty';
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

const v1 = bandOf(POLICY_V1);
const v2 = bandOf(POLICY_V2);

describe('the difficulty of practice', () => {
	it('stays put while there is too little to read', () => {
		expect(directionFor([true, true], v1)).toBe(0);
	});

	it('goes harder above the target range and easier below it', () => {
		expect(directionFor([true, true, true, true, true, true], v1)).toBe(1);
		expect(directionFor([true, false, false, true, false, false], v1)).toBe(-1);
		// Five of six is 83 percent: inside the band.
		expect(directionFor([true, true, false, true, true, true], v1)).toBe(0);
	});

	it('reads only the last attempts', () => {
		const old = Array.from({ length: 20 }, () => false);
		expect(directionFor([...old, true, true, true, true, true, true], v1)).toBe(1);
	});

	it('lets the learner overrule the rate', () => {
		expect(directionFor([false, false, false, false], v1, 'harder')).toBe(1);
		expect(directionFor([true, true, true, true], v1, 'easier')).toBe(-1);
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

describe('the band of the course policy (T1)', () => {
	it('reads 0.75 to 0.85 over six under version 1 and 0.70 to 0.90 over twelve under version 2', () => {
		expect(v1).toEqual({ low: 0.75, high: 0.85, window: 6, minAttempts: 3 });
		expect(v2).toEqual({ low: 0.7, high: 0.9, window: 12, minAttempts: 4 });
	});

	it('reads a longer window against a wider band under version 2', () => {
		// Version 1 reads the last six (all correct); version 2 the last twelve, 10 of 12 = 83 percent.
		const recent = [false, false, ...Array.from({ length: 10 }, () => true)];
		expect(directionFor(recent, v1)).toBe(1);
		expect(directionFor(recent, v2)).toBe(0);
	});

	it('waits for four counted attempts under version 2', () => {
		expect(directionFor([true, true, true], v1)).toBe(1);
		expect(directionFor([true, true, true], v2)).toBe(0);
	});
});

describe('empirical difficulty (T2)', () => {
	const answers = (itemId: string, templateId: string, n: number, s: number) => ({
		itemId,
		templateId,
		answers: n,
		successes: s
	});

	it('has the band middle as the estimate where nobody has answered, and no evidence', () => {
		const estimates = empiricalSuccess([answers('a', 't', 0, 0)], v2);
		expect(estimates.get('a')).toEqual({ p: 0.8, evidence: 0 });
	});

	it('shrinks an item with few answers toward its template, one with many toward its own rate', () => {
		const estimates = empiricalSuccess(
			[answers('few', 't', 1, 0), answers('many', 't', 200, 40), answers('other', 't', 20, 18)],
			v2
		);
		const few = estimates.get('few')!.p;
		const many = estimates.get('many')!.p;
		expect(many).toBeGreaterThan(0.2);
		expect(many).toBeLessThan(0.23);
		// One failure says little: the item stays near its template, not at 0.
		expect(few).toBeGreaterThan(0.2);
		expect(estimates.get('other')!.p).toBeGreaterThan(few);
	});

	it('gives an item nobody answered the rate of its template', () => {
		const estimates = empiricalSuccess(
			[answers('hard', 'h', 50, 10), answers('fresh', 'h', 0, 0), answers('easy', 'e', 50, 48)],
			v2
		);
		expect(estimates.get('fresh')!.p).toBeLessThan(0.4);
		expect(estimates.get('fresh')!.evidence).toBe(50);
	});

	it('targets the band: the item nearest the middle for this learner, not the middle by time', () => {
		const estimates = empiricalSuccess(
			[answers('a', 'ta', 100, 30), answers('b', 'tb', 100, 80), answers('c', 'tc', 100, 98)],
			v2
		);
		const pool: PracticeCandidate[] = ['a', 'b', 'c'].map((itemId) => ({
			itemId,
			// The same expected time for all: by time the choice would be id order.
			expectedSeconds: 120,
			answerType: 'math',
			seen: false,
			success: estimates.get(itemId)
		}));
		expect(pickPracticeItem(pool, { direction: 0, band: v2 })).toBe('b');
		expect(pickPracticeItem(pool, { direction: 0, band: v2, choice: 'harder' })).toBe('b');
		// A learner far better than the average gets the hard item.
		expect(pickPracticeItem(pool, { direction: 0, band: v2, offset: 2.5 })).toBe('a');
	});

	it('reads the learner offset only from enough answers', () => {
		const strong = Array.from({ length: 12 }, () => ({ success: true, p: 0.5 }));
		expect(learnerOffset(strong.slice(0, 3), v2)).toBe(0);
		expect(learnerOffset(strong, v2)).toBeGreaterThan(2);
		expect(learnerOffset([{ success: true, p: null }], v2)).toBe(0);
	});
});

describe('the practice pool and the order of kinds (T3, T8, T9)', () => {
	const candidate = (
		itemId: string,
		extra: Partial<PracticeCandidate> = {}
	): PracticeCandidate => ({
		itemId,
		expectedSeconds: 120,
		answerType: 'math',
		seen: false,
		...extra
	});

	it('takes practice items before check items, a seen practice item before an unseen check item', () => {
		const pool = [
			candidate('check', { purpose: 'check' }),
			candidate('practice-seen', { purpose: 'practice', seen: true })
		];
		expect(pickPracticeItem(pool, { direction: 0 })).toBe('practice-seen');
		expect(
			pickPracticeItem([...pool, candidate('practice', { purpose: 'practice' })], { direction: 0 })
		).toBe('practice');
		expect(pickPracticeItem([candidate('check', { purpose: 'check' })], { direction: 0 })).toBe(
			'check'
		);
	});

	it('takes a seen check item before an unseen one, and leaves the last unseen ones for checks', () => {
		const checks = [
			candidate('a-unseen', { purpose: 'check' }),
			candidate('b-unseen', { purpose: 'check' }),
			candidate('z-seen', { purpose: 'check', seen: true })
		];
		expect(pickPracticeItem(checks, { direction: 0, keepUnseenChecks: 1 })).toBe('z-seen');
		const unseen = checks.slice(0, 2);
		expect(pickPracticeItem(unseen, { direction: 0, keepUnseenChecks: 1 })).not.toBeNull();
		expect(pickPracticeItem(unseen.slice(0, 1), { direction: 0, keepUnseenChecks: 1 })).toBeNull();
		expect(pickPracticeItem(unseen, { direction: 0, keepUnseenChecks: 2 })).toBeNull();
		// A practice item is taken whatever the reserve.
		expect(
			pickPracticeItem(
				[...unseen.slice(0, 1), candidate('p', { purpose: 'practice', seen: true })],
				{
					direction: 0,
					keepUnseenChecks: 1
				}
			)
		).toBe('p');
	});

	it('reads the kind of the item, then of the skill, and the answer type only as the fallback', () => {
		expect(
			kindOfTask({ declaredKind: 'conceptual', skillKind: 'procedural', answerType: 'math' })
		).toBe('conceptual');
		expect(kindOfTask({ declaredKind: null, skillKind: 'conceptual', answerType: 'math' })).toBe(
			'conceptual'
		);
		expect(kindOfTask({ declaredKind: 'other', skillKind: 'proof', answerType: 'choice' })).toBe(
			'conceptual'
		);
		const pool = [
			candidate('p', { kind: 'procedural', answerType: 'choice' }),
			candidate('q', { kind: 'conceptual', answerType: 'math' })
		];
		expect(pickPracticeItem(pool, { direction: 0, lastKind: 'procedural' })).toBe('q');
		expect(pickPracticeItem(pool, { direction: 0, lastKind: 'conceptual' })).toBe('p');
	});

	it('follows a revealed solution with another variant of the same template where one is left', () => {
		const pool = [
			candidate('a', { templateId: 'other', expectedSeconds: 60 }),
			candidate('b', { templateId: 'same', expectedSeconds: 300 }),
			candidate('c', { templateId: 'other', expectedSeconds: 120 })
		];
		expect(pickPracticeItem(pool, { direction: 0 })).toBe('c');
		expect(pickPracticeItem(pool, { direction: 0, sameTemplateAs: 'same' })).toBe('b');
		expect(pickPracticeItem(pool.slice(0, 1), { direction: 0, sameTemplateAs: 'same' })).toBe('a');
		const estimates = new Map([
			['a', { p: 0.8, evidence: 20 }],
			['b', { p: 0.3, evidence: 20 }]
		]);
		const measured = pool
			.slice(0, 2)
			.map((entry) => ({ ...entry, success: estimates.get(entry.itemId) }));
		expect(pickPracticeItem(measured, { direction: 0, band: v2 })).toBe('a');
		expect(pickPracticeItem(measured, { direction: 0, band: v2, sameTemplateAs: 'same' })).toBe(
			'b'
		);
	});
});
