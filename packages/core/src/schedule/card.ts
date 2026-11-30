import {
	createEmptyCard,
	fsrs,
	generatorParameters,
	type Card,
	type FSRS,
	type Grade,
	State
} from 'ts-fsrs';
import type { PolicyParams } from '../policy';
import { DAY_MS, dayStart } from './time';

/** The ts-fsrs rating: 1 Again, 2 Hard, 3 Good, 4 Easy. */
export type FsrsGrade = 1 | 2 | 3 | 4;

/**
 * A card of the scheduler as plain numbers, so that it can be stored in `skill_state.counters`.
 * Times are milliseconds since the epoch. Version 6.0.1 of `ts-fsrs` is pinned exactly: a new
 * version may change the numbers, and the stored cards and review log are only comparable under
 * the version that wrote them.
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

export const ALGORITHM = 'fsrs-6.0.1';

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

const schedulers = new Map<string, FSRS>();

/** Default FSRS parameters, no fuzz (the schedule must be replayable), whole-day intervals. */
function scheduler(retention: number, maxIntervalDays: number): FSRS {
	const key = `${retention}/${maxIntervalDays}`;
	let found = schedulers.get(key);
	if (!found) {
		found = fsrs(
			generatorParameters({
				request_retention: retention,
				maximum_interval: maxIntervalDays,
				enable_fuzz: false,
				// Checks happen in sessions, not minutes apart: no learning steps.
				enable_short_term: false
			})
		);
		schedulers.set(key, found);
	}
	return found;
}

const toCard = (card: SerialCard): Card => ({
	due: new Date(card.due),
	stability: card.stability,
	difficulty: card.difficulty,
	scheduled_days: card.scheduledDays,
	learning_steps: card.learningSteps,
	reps: card.reps,
	lapses: card.lapses,
	state: card.state as State,
	...(card.lastReview === null ? {} : { last_review: new Date(card.lastReview) })
});

const fromCard = (card: Card): SerialCard => ({
	due: card.due.getTime(),
	stability: card.stability,
	difficulty: card.difficulty,
	scheduledDays: card.scheduled_days,
	learningSteps: card.learning_steps,
	reps: card.reps,
	lapses: card.lapses,
	state: card.state,
	lastReview: card.last_review ? card.last_review.getTime() : null
});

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
	/** Whole days since the previous review; zero for the first. */
	elapsedDays: number;
}

/**
 * One review. The interval of the library is cut at the maximum interval of the policy and at the
 * day before the exam; the stability and difficulty stay as the library computed them, so the
 * cap shortens the wait without changing what the learner is assumed to know.
 */
export function reviewCard(
	card: SerialCard | null,
	grade: FsrsGrade,
	at: number,
	params: ScheduleParams
): Reviewed {
	const engine = scheduler(params.retention, params.maxIntervalDays);
	const before = card ? toCard(card) : createEmptyCard(new Date(at));
	const result = engine.next(before, new Date(at), grade as Grade);
	const next = fromCard(result.card);
	const scheduledDays = Math.min(next.scheduledDays, examCapDays(params.examDate, at));
	const elapsedDays =
		card?.lastReview == null ? 0 : Math.max(0, Math.floor((at - card.lastReview) / DAY_MS));
	return {
		card: { ...next, scheduledDays, due: at + scheduledDays * DAY_MS },
		scheduledDays,
		elapsedDays
	};
}

/** The probability of recalling the card at `at`; 0 for a skill that was never reviewed. */
export function predictedRecall(
	card: SerialCard | null,
	at: number,
	params: Pick<ScheduleParams, 'retention' | 'maxIntervalDays'>
): number {
	if (!card || card.lastReview === null) return 0;
	return scheduler(params.retention, params.maxIntervalDays).retrievability(
		toCard(card),
		new Date(at)
	);
}
