import type { PolicyParams } from '../policy';

/** How much of the game layer a person sees. `off` hides it entirely and changes nothing else. */
export const gameModes = ['full', 'calm', 'off'] as const;
export type GameMode = (typeof gameModes)[number];

/**
 * Numbers of the game layer that policy version 1 does not carry in its `game` section yet. They
 * are read from the policy when it has them and come from here otherwise, so that policy 1 stays
 * as it was seeded. A later policy version states them in its own `game` section.
 */
export interface GameExtras {
	quests_per_day: number;
	/** Goal days in a week that complete the weekly quest. */
	weekly_goal_days: number;
	/** A correct check this long after the previous attempt on the skill earns "Long way back". */
	long_way_back_days: number;
	/** Correct checks on variants not seen before that earn "Fresh eyes". */
	fresh_eyes_checks: number;
	/** The last this many checks decide "Well calibrated". */
	calibration_window: number;
	/** Largest accepted gap between stated confidence and accuracy, as a share (0.1 is 10 points). */
	calibration_tolerance: number;
	/** Stated confidence 1 to 4 read as a probability of being right. */
	confidence_probability: number[];
	steady_tiers: number[];
	mastered_tiers: number[];
	/** The bonus of a chest opened on the lesson path, once per chest. */
	chest_xp: number;
}

export const GAME_EXTRAS_V1: GameExtras = {
	quests_per_day: 3,
	weekly_goal_days: 5,
	long_way_back_days: 14,
	fresh_eyes_checks: 10,
	calibration_window: 30,
	calibration_tolerance: 0.1,
	confidence_probability: [0.25, 0.5, 0.75, 0.95],
	steady_tiers: [7, 30, 100],
	mastered_tiers: [5, 10, 25, 50],
	chest_xp: 20
};

export type GameRules = PolicyParams['game'] &
	GameExtras & {
		/** Confidence at or above this counts as fairly sure or certain. */
		high_confidence: number;
	};

/** The game rules of a policy: its `game` section over the defaults of {@link GAME_EXTRAS_V1}. */
export function gameRules(policy: Pick<PolicyParams, 'game' | 'mastery'>): GameRules {
	return {
		...GAME_EXTRAS_V1,
		...policy.game,
		high_confidence: policy.mastery.high_confidence
	};
}
