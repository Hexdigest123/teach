import { describe, expect, it } from 'vitest';
import { attempt, DAY, RULES, T0 } from './fixtures';
import {
	attemptXp,
	contextOf,
	EMPTY_CONTEXT,
	addEventsToState,
	emptyGameState,
	newTracker,
	track
} from './xp';

const total = (parts: { xp: number }[]) => parts.reduce((sum, part) => sum + part.xp, 0);

describe('check XP', () => {
	it('pays the base, correctness, gap and calibration parts of docs/03', () => {
		const context = {
			...EMPTY_CONTEXT,
			previous: { at: new Date(T0 - 8 * DAY), outcome: 'correct' as const }
		};
		const parts = attemptXp(attempt({ id: 'a', confidence: 4 }), context, RULES);
		expect(parts).toEqual([
			{ kind: 'task', xp: 10 },
			{ kind: 'correct', xp: 5 },
			{ kind: 'gap', xp: 10 },
			{ kind: 'confidence', xp: 3 }
		]);
		expect(total(parts)).toBe(28);
	});

	it('pays nothing for a skipped check or practice task, and a skip uses no daily place', () => {
		const skip = attempt({ id: 's', outcome: 'incorrect', confidence: 1, skipped: true });
		expect(attemptXp(skip, EMPTY_CONTEXT, RULES)).toEqual([]);
		expect(attemptXp({ ...skip, mode: 'practice' }, EMPTY_CONTEXT, RULES)).toEqual([]);
		const tracker = newTracker();
		const day = '2026-01-05';
		track(tracker, skip, contextOf(tracker, skip, day), day);
		const practiceSkip = { ...skip, id: 'p', itemId: 'item-p', mode: 'practice' as const };
		track(tracker, practiceSkip, contextOf(tracker, practiceSkip, day), day);
		const next = attempt({ id: 'n' });
		expect(contextOf(tracker, next, day)).toMatchObject({ skillDayChecks: 0, dayPractice: 0 });
		// The skipped item was seen: answering it later earns nothing either.
		const again = attempt({ id: 'r', itemId: skip.itemId });
		expect(attemptXp(again, contextOf(tracker, again, day), RULES)).toEqual([]);
	});

	it('pays 10 for a wrong answer and 13 when the doubt was honest', () => {
		expect(total(attemptXp(attempt({ id: 'a', outcome: 'incorrect' }), EMPTY_CONTEXT, RULES))).toBe(
			10
		);
		expect(
			total(
				attemptXp(attempt({ id: 'a', outcome: 'incorrect', confidence: 1 }), EMPTY_CONTEXT, RULES)
			)
		).toBe(13);
		expect(
			total(
				attemptXp(attempt({ id: 'a', outcome: 'incorrect', confidence: 4 }), EMPTY_CONTEXT, RULES)
			)
		).toBe(10);
	});

	it('gives no gap bonus for six days and the bonus for seven', () => {
		const at = (days: number) => ({
			...EMPTY_CONTEXT,
			previous: { at: new Date(T0 - days * DAY), outcome: 'correct' as const }
		});
		const kinds = (days: number) =>
			attemptXp(attempt({ id: 'a' }), at(days), RULES).map((part) => part.kind);
		expect(kinds(6.9)).not.toContain('gap');
		expect(kinds(7)).toContain('gap');
	});

	it('pays nothing for a second attempt on an item and past three tasks per skill and day', () => {
		expect(
			attemptXp(attempt({ id: 'a' }), { ...EMPTY_CONTEXT, checkItemSeen: true }, RULES)
		).toEqual([]);
		expect(attemptXp(attempt({ id: 'a' }), { ...EMPTY_CONTEXT, skillDayChecks: 3 }, RULES)).toEqual(
			[]
		);
		expect(
			attemptXp(attempt({ id: 'a' }), { ...EMPTY_CONTEXT, skillDayChecks: 2 }, RULES)
		).not.toEqual([]);
	});

	it('pays nothing while pending and no bonus for an inconclusive or partial answer', () => {
		expect(attemptXp(attempt({ id: 'a', outcome: 'pending' }), EMPTY_CONTEXT, RULES)).toEqual([]);
		expect(
			total(
				attemptXp(
					attempt({ id: 'a', outcome: 'inconclusive', confidence: 4 }),
					EMPTY_CONTEXT,
					RULES
				)
			)
		).toBe(10);
		expect(
			total(
				attemptXp(attempt({ id: 'a', outcome: 'partial', confidence: 1 }), EMPTY_CONTEXT, RULES)
			)
		).toBe(10);
	});
});

describe('practice and other modes', () => {
	it('pays 4 per practice task up to 40 a day, then nothing', () => {
		const practice = (dayPractice: number) =>
			total(
				attemptXp(attempt({ id: 'a', mode: 'practice' }), { ...EMPTY_CONTEXT, dayPractice }, RULES)
			);
		expect(practice(0)).toBe(4);
		expect(practice(9)).toBe(4);
		expect(practice(10)).toBe(0);
	});

	it('pays a wrong practice answer the same as a right one', () => {
		const wrong = attempt({ id: 'a', mode: 'practice', outcome: 'incorrect' });
		expect(total(attemptXp(wrong, EMPTY_CONTEXT, RULES))).toBe(4);
	});

	it('pays nothing per probe, introduction answer or mock answer', () => {
		for (const mode of ['diagnose', 'introduce', 'mock'] as const) {
			expect(attemptXp(attempt({ id: 'a', mode }), EMPTY_CONTEXT, RULES)).toEqual([]);
		}
	});
});

describe('XP in the game state', () => {
	it('refuses a negative event and counts the week of the latest event', () => {
		const event = (xp: number, localDay: string) => ({
			kind: 'task' as const,
			xp,
			courseId: null,
			attemptId: null,
			localDay,
			sourceKey: `k${xp}${localDay}`,
			policyVersion: 1
		});
		expect(() => addEventsToState(emptyGameState(1), [event(-1, '2026-01-05')])).toThrow();
		const state = addEventsToState(emptyGameState(1), [
			event(10, '2026-01-06'),
			event(5, '2026-01-13'),
			event(7, '2026-01-14'),
			event(100, '2026-01-07')
		]);
		expect(state).toMatchObject({ xpTotal: 122, xpWeek: 12, weekStart: '2026-01-12' });
	});
});
