import type { VerdictSource } from './learning';

/**
 * Policy version 1: every threshold of docs/03-learning-design.md as data. The rows of the
 * `policy` table are immutable; a change of any number here is a new version with its own
 * constant, never an edit of this one. The migration that seeds version 1 and a test that
 * compares it with the table keep the two in step.
 *
 * Keys are snake_case because the object is stored as it is, in a jsonb column.
 */
export interface PolicyParams {
	schema_version: number;
	[key: string]: unknown;
	/** Learning to consolidating, counted over practice attempts without a revealed solution. */
	entry_gate: {
		min_attempts: number;
		window: number;
		min_correct_in_window: number;
		min_variants: number;
		max_hint_rung: number;
	};
	/** Consolidating to mastered, counted over check and mock attempts with a deterministic verdict. */
	mastery: {
		min_correct: number;
		min_days: number;
		min_variants: number;
		min_gap_days: number;
		/** Confidence at or above this counts as high; below it the skill is fragile. */
		high_confidence: number;
		extra_checks_when_fragile: number;
	};
	schedule: {
		algorithm: string;
		target_retention: number;
		target_retention_min: number;
		target_retention_max: number;
		max_interval_days: number;
		/** Correct but slower than this multiple of the expected time grades Hard. */
		hard_time_factor: number;
		/** Correct, certain and faster than this multiple of the expected time grades Easy. */
		easy_time_factor: number;
		/** Correct with confidence at or below this grades Hard. */
		hard_confidence_max: number;
		/** Attempts on a skill before the learner's own median replaces the template's estimate. */
		own_time_min_attempts: number;
	};
	diagnosis: { max_probes: number };
	practice: { success_low: number; success_high: number };
	session: {
		default_minutes: number;
		introduce_only_if_due_within: number;
		new_skills_max_share: number;
	};
	/** Which verdict sources decide on their own. `lean` joins them when its gate is passed. */
	resolution: {
		deterministic_sources: VerdictSource[];
		lean_gate_passed: boolean;
	};
	game: {
		check_task_xp: number;
		check_correct_xp: number;
		check_return_after_gap_xp: number;
		check_return_gap_days: number;
		check_calibrated_xp: number;
		check_tasks_per_skill_per_day: number;
		practice_task_xp: number;
		practice_daily_cap_xp: number;
		introduction_xp: number;
		diagnosis_xp: number;
		mock_sitting_xp: number;
		quest_xp: number;
		weekly_quest_xp: number;
		streak_freeze_every_days: number;
		streak_freezes_max: number;
		board_daily_cap_xp: number;
	};
}

export const POLICY_V1_VERSION = 1;

export const POLICY_V1: PolicyParams = {
	schema_version: 1,
	entry_gate: {
		min_attempts: 4,
		window: 4,
		min_correct_in_window: 3,
		min_variants: 2,
		max_hint_rung: 1
	},
	mastery: {
		min_correct: 3,
		min_days: 3,
		min_variants: 2,
		min_gap_days: 7,
		high_confidence: 3,
		extra_checks_when_fragile: 1
	},
	schedule: {
		algorithm: 'fsrs',
		target_retention: 0.9,
		target_retention_min: 0.8,
		target_retention_max: 0.95,
		max_interval_days: 180,
		hard_time_factor: 2,
		easy_time_factor: 0.5,
		hard_confidence_max: 2,
		own_time_min_attempts: 5
	},
	diagnosis: { max_probes: 25 },
	practice: { success_low: 0.75, success_high: 0.85 },
	session: {
		default_minutes: 30,
		introduce_only_if_due_within: 0.7,
		new_skills_max_share: 0.3
	},
	resolution: {
		deterministic_sources: ['key', 'cas', 'tests'],
		lean_gate_passed: false
	},
	game: {
		check_task_xp: 10,
		check_correct_xp: 5,
		check_return_after_gap_xp: 10,
		check_return_gap_days: 7,
		check_calibrated_xp: 3,
		check_tasks_per_skill_per_day: 3,
		practice_task_xp: 4,
		practice_daily_cap_xp: 40,
		introduction_xp: 15,
		diagnosis_xp: 30,
		mock_sitting_xp: 50,
		quest_xp: 20,
		weekly_quest_xp: 50,
		streak_freeze_every_days: 7,
		streak_freezes_max: 2,
		board_daily_cap_xp: 300
	}
};

/** The sources that decide on their own under a policy: its list, plus `lean` once its gate is passed. */
export function deterministicSources(policy: Pick<PolicyParams, 'resolution'>): VerdictSource[] {
	const sources = new Set(policy.resolution.deterministic_sources);
	if (policy.resolution.lean_gate_passed) sources.add('lean');
	return [...sources];
}
