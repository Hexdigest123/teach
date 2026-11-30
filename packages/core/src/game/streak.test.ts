import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { addDays, eachDay } from './day';
import { RULES } from './fixtures';
import { applyGoalDay, EMPTY_STREAK, liveStreak, walkLapses, type StreakState } from './streak';

const START = '2026-01-05';

function play(goalOffsets: number[], due: Set<string>) {
	let state: StreakState = EMPTY_STREAK;
	const spent: string[] = [];
	const broken: string[] = [];
	for (const offset of [...new Set(goalOffsets)].sort((a, b) => a - b)) {
		const step = applyGoalDay(state, addDays(START, offset), due, RULES);
		state = step.state;
		spent.push(...step.spent);
		broken.push(...step.broken);
	}
	return { state, spent, broken };
}

describe('streak', () => {
	it('counts consecutive goal days and keeps the best', () => {
		const all = new Set(eachDay(START, addDays(START, 30)));
		const { state } = play([0, 1, 2, 3], all);
		expect(state).toMatchObject({ streak: 4, best: 4 });
		const later = play([0, 1, 2, 3, 10], all);
		expect(later.state).toMatchObject({ streak: 1, best: 4 });
	});

	it('earns a freeze after seven goal days and holds at most two', () => {
		const none = new Set<string>();
		expect(play([0, 1, 2, 3, 4, 5, 6], none).state.freezes).toBe(1);
		expect(
			play(
				Array.from({ length: 14 }, (_, i) => i),
				none
			).state.freezes
		).toBe(2);
		expect(
			play(
				Array.from({ length: 28 }, (_, i) => i),
				none
			).state.freezes
		).toBe(2);
	});

	it('spends a freeze on a day with due checks and lets the streak continue without growing', () => {
		const due = new Set([addDays(START, 7)]);
		const { state, spent, broken } = play([0, 1, 2, 3, 4, 5, 6, 8], due);
		expect(spent).toEqual([addDays(START, 7)]);
		expect(broken).toEqual([]);
		expect(state).toMatchObject({ streak: 8, freezes: 0 });
	});

	it('returns to zero on a due day without a freeze', () => {
		const due = new Set([addDays(START, 2)]);
		const { state, broken } = play([0, 1, 3], due);
		expect(broken).toEqual([addDays(START, 2)]);
		expect(state).toMatchObject({ streak: 1, best: 2 });
	});

	it('shows the live streak without treating today as a lapse', () => {
		const due = new Set([addDays(START, 1), addDays(START, 2)]);
		const { state } = play([0], due);
		expect(liveStreak(state, addDays(START, 1), due).streak).toBe(1);
		expect(liveStreak(state, addDays(START, 2), due).streak).toBe(0);
	});

	it('never breaks over rest days, however long (property)', () => {
		fc.assert(
			fc.property(
				fc.uniqueArray(fc.integer({ min: 0, max: 200 }), { maxLength: 60 }),
				(offsets) => {
					const { state, broken, spent } = play(offsets, new Set());
					expect(broken).toEqual([]);
					expect(spent).toEqual([]);
					expect(state.streak).toBe(offsets.length === 0 ? 0 : state.streak);
					expect(state.best).toBeGreaterThanOrEqual(state.streak);
					// With nothing ever due, the streak is simply the number of goal days.
					expect(state.streak).toBe(offsets.length);
				}
			)
		);
	});

	it('spends freezes only on days with due checks and never goes below zero (property)', () => {
		fc.assert(
			fc.property(
				fc.uniqueArray(fc.integer({ min: 0, max: 120 }), { maxLength: 80 }),
				fc.uniqueArray(fc.integer({ min: 0, max: 120 }), { maxLength: 120 }),
				(goals, dueOffsets) => {
					const due = new Set(dueOffsets.map((offset) => addDays(START, offset)));
					const { state, spent, broken } = play(goals, due);
					for (const day of [...spent, ...broken]) expect(due.has(day)).toBe(true);
					expect(state.freezes).toBeGreaterThanOrEqual(0);
					expect(state.freezes).toBeLessThanOrEqual(RULES.streak_freezes_max);
					expect(state.streak).toBeGreaterThanOrEqual(0);
					expect(walkLapses(state, addDays(START, 400), new Set()).state).toEqual(state);
				}
			)
		);
	});
});
