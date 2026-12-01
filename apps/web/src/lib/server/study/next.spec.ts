import { describe, expect, it } from 'vitest';
import { nextOf } from './next.ts';

const DAY = 86_400_000;
const now = Date.parse('2026-12-01T18:00:00Z');

describe('what the feedback says happens next', () => {
	it('names relearning after a failed check when it follows', () => {
		expect(nextOf({ outcome: 'incorrect', relearning: true, dueAt: now + DAY, now })).toEqual({
			kind: 'relearn'
		});
		expect(nextOf({ outcome: 'partial', relearning: true, dueAt: null, now })).toEqual({
			kind: 'relearn'
		});
	});

	it('gives the days until the skill is due, as the schedule counts them', () => {
		const at = (iso: string) => Date.parse(iso);
		expect(
			nextOf({ outcome: 'correct', relearning: true, dueAt: at('2026-12-05T00:00:00Z'), now })
		).toEqual({
			kind: 'returns',
			days: 4
		});
		expect(nextOf({ outcome: 'incorrect', relearning: false, dueAt: now - DAY, now })).toEqual({
			kind: 'returns',
			days: 0
		});
	});

	it('says nothing for an undecided check and "later" for a skill without a date', () => {
		expect(nextOf({ outcome: 'inconclusive', relearning: true, dueAt: null, now })).toBeNull();
		expect(nextOf({ outcome: 'incorrect', relearning: false, dueAt: null, now })).toEqual({
			kind: 'later'
		});
	});

	it('says that relearning follows a pending check only if it turns out wrong', () => {
		expect(nextOf({ outcome: 'pending', relearning: true, dueAt: null, now })).toEqual({
			kind: 'relearn_if_wrong'
		});
		expect(nextOf({ outcome: 'pending', relearning: false, dueAt: null, now })).toBeNull();
	});
});
