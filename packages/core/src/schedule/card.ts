import type { PolicyParams } from '../policy';
import { nextMemory, retrievability, scheduleDays } from './fsrs';
import { DAY_MS, dayStart } from './time';

/** The FSRS rating: 1 Again, 2 Hard, 3 Good, 4 Easy. */
export type FsrsGrade = 1 | 2 | 3 | 4;

/**
 * A card of the scheduler as plain numbers, so that it can be stored in `skill_state.counters`.
 * Times are milliseconds since the epoch. The algorithm is FSRS-6 with the default weights,
 * implemented in `fsrs.ts`; the stored cards and the review log are comparable under it.
 */
export interface SerialCard {
	due: number;
	stability: number;
	difficulty: number;
	scheduledDays: number;
	learningSteps: number;
	reps: number;
	lapses: number;
	state: number;
	lastReview: number | null;
}

export interface ScheduleParams {
	/** Wanted probability of recall at the due date, between 0 and 1. */
	retention: number;
	maxIntervalDays: number;
	/** `YYYY-MM-DD`; no interval ends after the day before. Null for an open-ended schedule. */
	examDate: string | null;
}

export interface ScheduleOverrides {
	examDate?: string | null;
	/** The enrolment's target retention; clamped to the range of the policy. */
	targetRetention?: number | null;
}

export const ALGORITHM = 'fsrs-6';

/** The parameters of the schedule under a policy and the settings of an enrolment. */
export function scheduleParams(
	policy: Pick<PolicyParams, 'schedule'>,
	overrides: ScheduleOverrides = {}
): ScheduleParams {
	const { schedule } = policy;
	const wanted = overrides.targetRetention ?? schedule.target_retention;
	return {
		retention: Math.min(
			schedule.target_retention_max,
			Math.max(schedule.target_retention_min, wanted)
		),
		maxIntervalDays: schedule.max_interval_days,
		examDate: overrides.examDate ?? null
	};
}

/**
 * The longest interval in whole days that still ends before the exam starts, for a review at
 * `at`. Zero when the review is on the exam's eve or later. Infinite without an exam date.
 */
export function examCapDays(examDate: string | null, at: number): number {
	if (examDate === null) return Infinity;
	return Math.max(0, Math.floor((dayStart(examDate) - 1 - at) / DAY_MS));
}

export interface Reviewed {
	card: SerialCard;
	scheduledDays: number;
	/** Whole calendar days (UTC) since the previous review; zero for the first. */
	elapsedDays: number;
}

const utcDayNumber = (at: number): number => Math.floor(at / DAY_MS);

/**
 * One review. The interval of the schedule is cut at the maximum interval and at the day before
 * the exam; the stability and difficulty stay as computed, so the cap shortens the wait without
 * changing what the learner is assumed to know. A card is `state` 2 (review) from its first
 * review on, since there are no learning steps.
 */
export function reviewCard(
	card: SerialCard | null,
	grade: FsrsGrade,
	at: number,
	params: ScheduleParams
): Reviewed {
	const previous = card ? { stability: card.stability, difficulty: card.difficulty } : null;
	// The gap in calendar days of UTC, as the library counted it.
	const elapsedDays =
		card?.lastReview == null ? 0 : Math.max(0, utcDayNumber(at) - utcDayNumber(card.lastReview));
	const memory = nextMemory(previous, elapsedDays, grade);
	const days = scheduleDays(previous, elapsedDays, grade, params.retention, params.maxIntervalDays);
	const scheduledDays = Math.min(days, examCapDays(params.examDate, at));
	return {
		card: {
			due: at + scheduledDays * DAY_MS,
			stability: memory.stability,
			difficulty: memory.difficulty,
			scheduledDays,
			learningSteps: 0,
			reps: (card?.reps ?? 0) + 1,
			lapses: (card?.lapses ?? 0) + (card && grade === 1 ? 1 : 0),
			state: 2,
			lastReview: at
		},
		scheduledDays,
		elapsedDays
	};
}

/** The probability of recalling the card at `at`; 0 for a skill that was never reviewed. */
export function predictedRecall(card: SerialCard | null, at: number): number {
	if (!card || card.lastReview === null) return 0;
	return retrievability(Math.max(Math.floor((at - card.lastReview) / DAY_MS), 0), card.stability);
}
