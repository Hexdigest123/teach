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
	/**
	 * The rules of status derivation. `1`: as built in M6, kept so that a log judged under version
	 * 1 replays to the same states. `2`: with the corrections of the research review of 2026-12-01
	 * (docs/03, "As built in the research review"): a check on a learning skill counts, a correct
	 * check on an unseen skill makes it provisional, inference comes only from a sure skill, the gap
	 * rule near an exam reads the schedule's own cap, a probe counts only with a deterministic
	 * verdict, and a missing confidence never counts as high.
	 */
	status: {
		rules: 1 | 2;
	};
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
		/**
		 * Failed checks in a row that clear the mastery evidence and return a mastered skill to
		 * consolidating. A single failure followed by a correct check keeps the evidence; it is
		 * still a lapse in the schedule.
		 */
		failures_to_demote: number;
	};
	schedule: {
		/** The algorithm name stored with each review. */
		algorithm: string;
		/**
		 * `graded`: Again, Hard, Good, Easy from correctness, confidence and time. `binary`: Again
		 * or Good only, until the course has data to fit what Hard and Easy mean.
		 */
		grading: 'graded' | 'binary';
		/** Checks whose durations give the learner's own median time on a skill. */
		duration_window: number;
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
	/** How the per-skill expertise level (novice, intermediate, advanced) moves with practice. */
	expertise: {
		/** Hint-free practice results in a row (correct or failed) that move the level one step. */
		shift_after: number;
		/** At most this many steps away from the level the status gives. */
		max_level_shift: number;
	};
	diagnosis: {
		max_probes: number;
		/**
		 * Wrong answers on a skill before the skills that require it are blocked. Below it the
		 * skill is `uncertain`: its prerequisites are probed and it may be probed again.
		 */
		wrong_to_block: number;
		/** A wrong answer given with high confidence blocks at once. */
		block_on_confident_wrong: boolean;
		/**
		 * Probes asked after the diagnosis has settled, on a randomly chosen settled skill, whose
		 * answer changes nothing and measures how often the inferences are right.
		 */
		validation_probes: number;
		/** Show every answered probe with its reference solution when the diagnosis ends. */
		review_at_end: boolean;
	};
	practice: {
		success_low: number;
		success_high: number;
		/** Practice attempts on the skill the success rate is read from. */
		window: number;
		/** Fewer counted attempts than this leave the difficulty where it is. */
		min_attempts: number;
	};
	/** After a failed check: practice on the same skill, with feedback, until correct. */
	relearning: {
		/** Practice tasks at most; 0 turns relearning off. */
		max_tasks: number;
	};
	introduction: {
		/** For an advanced learner: show the worked example after the task `always`, or only `after_failure`. */
		advanced_example: 'always' | 'after_failure';
	};
	/** The readiness band of a mock exam. */
	readiness: {
		unreviewed_recall: number;
		unreviewed_half_width: number;
		min_half_width: number;
		max_half_width: number;
		/** Reviews below this make a skill thin evidence. */
		thin_evidence_reps: number;
		/** Graded sittings before the band is shifted by the earlier misses. */
		min_sittings_to_calibrate: number;
	};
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

/**
 * Policy version 1 as it is stored in the `policy` table (migration 0004). Keys added later are
 * not in the stored row; `POLICY_V1` fills them with the behaviour version 1 had in code.
 */
export const POLICY_V1_STORED = {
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
		deterministic_sources: ['key', 'cas', 'tests'] as VerdictSource[],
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

/** Version 1 with every key: the stored row plus what version 1 did where the row says nothing. */
export const POLICY_V1: PolicyParams = {
	...POLICY_V1_STORED,
	status: { rules: 1 },
	mastery: { ...POLICY_V1_STORED.mastery, failures_to_demote: 1 },
	schedule: { ...POLICY_V1_STORED.schedule, grading: 'graded', duration_window: 25 },
	expertise: { shift_after: 2, max_level_shift: 2 },
	diagnosis: {
		...POLICY_V1_STORED.diagnosis,
		wrong_to_block: 1,
		block_on_confident_wrong: true,
		validation_probes: 0,
		review_at_end: false
	},
	practice: { ...POLICY_V1_STORED.practice, window: 6, min_attempts: 3 },
	relearning: { max_tasks: 0 },
	introduction: { advanced_example: 'always' },
	readiness: {
		unreviewed_recall: 0.25,
		unreviewed_half_width: 0.25,
		min_half_width: 0.05,
		max_half_width: 0.3,
		thin_evidence_reps: 2,
		min_sittings_to_calibrate: 1
	}
};

export const POLICY_V2_VERSION = 2;

/**
 * Policy version 2 (2026-12-01): the changes of the review of the cited research. A failed check
 * no longer wipes the evidence on its own, the schedule is graded pass or fail, the diagnosis
 * blocks only after a second wrong answer, shows its probes with solutions at the end and checks
 * its own inferences, practice reads a wider window against a tolerance band, a failed check is
 * followed by relearning, and the readiness band is shifted only after two graded sittings.
 */
export const POLICY_V2: PolicyParams = {
	...POLICY_V1,
	schema_version: 1,
	status: { rules: 2 },
	mastery: { ...POLICY_V1.mastery, failures_to_demote: 2 },
	schedule: { ...POLICY_V1.schedule, algorithm: 'fsrs-6', grading: 'binary' },
	diagnosis: {
		max_probes: 25,
		wrong_to_block: 2,
		block_on_confident_wrong: true,
		validation_probes: 1,
		review_at_end: true
	},
	practice: { success_low: 0.7, success_high: 0.9, window: 12, min_attempts: 4 },
	relearning: { max_tasks: 2 },
	introduction: { advanced_example: 'after_failure' },
	readiness: { ...POLICY_V1.readiness, min_sittings_to_calibrate: 2 }
};

/**
 * Version 2 as migration 0021 stored it: without `status`, which was added after the row was
 * written. `normalizePolicy` fills it from `POLICY_V2`, so the stored row keeps version 2's rules.
 */
export const POLICY_V2_STORED: Record<string, unknown> = Object.fromEntries(
	Object.entries(POLICY_V2).filter(([key]) => key !== 'status')
);

/** The policy a new course is judged under. */
export const CURRENT_POLICY_VERSION = POLICY_V2_VERSION;

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** The constant of each version, which fills the keys a stored row of that version lacks. */
const POLICY_DEFAULTS: readonly (readonly [number, PolicyParams])[] = [
	[POLICY_V2_VERSION, POLICY_V2],
	[POLICY_V1_VERSION, POLICY_V1]
];

/**
 * The parameters of a stored policy row with every key present: a section or key the row lacks
 * takes the value its version had in code (version 1's for version 1 and for an unknown version
 * below 2, version 2's from version 2 on), so a row written before a key existed keeps its
 * behaviour. Every reader of the `policy` table goes through this.
 */
export function normalizePolicy(
	stored: unknown,
	version: number = POLICY_V1_VERSION
): PolicyParams {
	const defaults = POLICY_DEFAULTS.find(([since]) => version >= since)?.[1] ?? POLICY_V1;
	const row = isRecord(stored) ? stored : {};
	const result: Record<string, unknown> = { ...defaults, ...row };
	for (const [key, base] of Object.entries(defaults)) {
		const value = row[key];
		if (isRecord(base) && isRecord(value)) result[key] = { ...base, ...value };
	}
	return result as PolicyParams;
}

/** The sources that decide on their own under a policy: its list, plus `lean` once its gate is passed. */
export function deterministicSources(policy: Pick<PolicyParams, 'resolution'>): VerdictSource[] {
	const sources = new Set(policy.resolution.deterministic_sources);
	if (policy.resolution.lean_gate_passed) sources.add('lean');
	return [...sources];
}
