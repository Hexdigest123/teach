import { addDays, eachDay, type LocalDay } from './day';
import type { GameRules } from './rules';

/** The streak as of the last goal day. Lapses after it are read, not stored: see {@link liveStreak}. */
export interface StreakState {
	streak: number;
	best: number;
	freezes: number;
	lastGoalDay: LocalDay | null;
}

export const EMPTY_STREAK: StreakState = { streak: 0, best: 0, freezes: 0, lastGoalDay: null };

export interface StreakStep {
	state: StreakState;
	/** Days on which a freeze was spent. Every one is a day with due checks. */
	spent: LocalDay[];
	/** Days on which the streak returned to zero. */
	broken: LocalDay[];
}

/**
 * Walks the days without a finished session from the day after the last goal day to `through`.
 * A day with nothing due is a rest day and changes nothing. A day with due checks spends a freeze
 * and the streak stays where it is, or, without one, returns to zero. The best streak is kept.
 */
export function walkLapses(
	state: StreakState,
	through: LocalDay,
	due: ReadonlySet<LocalDay>
): StreakStep {
	const spent: LocalDay[] = [];
	const broken: LocalDay[] = [];
	if (state.lastGoalDay === null) return { state, spent, broken };
	let { streak, freezes } = state;
	for (const day of eachDay(addDays(state.lastGoalDay, 1), through)) {
		if (streak === 0 || !due.has(day)) continue;
		if (freezes > 0) {
			freezes -= 1;
			spent.push(day);
		} else {
			streak = 0;
			broken.push(day);
		}
	}
	return { state: { ...state, streak, freezes }, spent, broken };
}

/** A goal day: at least one session was finished that day. A day already counted changes nothing. */
export function applyGoalDay(
	state: StreakState,
	day: LocalDay,
	due: ReadonlySet<LocalDay>,
	rules: Pick<GameRules, 'streak_freeze_every_days' | 'streak_freezes_max'>
): StreakStep {
	if (state.lastGoalDay !== null && day <= state.lastGoalDay) {
		return { state, spent: [], broken: [] };
	}
	const walked =
		state.lastGoalDay === null
			? { state, spent: [], broken: [] }
			: walkLapses(state, addDays(day, -1), due);
	let { streak, freezes, best } = walked.state;
	streak += 1;
	best = Math.max(best, streak);
	if (rules.streak_freeze_every_days > 0 && streak % rules.streak_freeze_every_days === 0) {
		freezes = Math.min(rules.streak_freezes_max, freezes + 1);
	}
	return {
		state: { streak, best, freezes, lastGoalDay: day },
		spent: walked.spent,
		broken: walked.broken
	};
}

/**
 * The streak a person sees on `today`: the stored state with the lapses of the days since the last
 * goal day applied. Today itself is not a lapse yet.
 */
export function liveStreak(
	state: StreakState,
	today: LocalDay,
	due: ReadonlySet<LocalDay>
): StreakState {
	return walkLapses(state, addDays(today, -1), due).state;
}
