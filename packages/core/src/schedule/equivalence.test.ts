import {
	createEmptyCard,
	fsrs,
	generatorParameters,
	State,
	type Card,
	type FSRS,
	type Grade
} from 'ts-fsrs';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DAY_MS, dayStart } from './time';
import {
	examCapDays,
	predictedRecall,
	reviewCard,
	type FsrsGrade,
	type ScheduleParams,
	type SerialCard
} from './card';

/** The library as it was used before it was replaced, kept here to prove the replacement equal. */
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

function referenceReview(
	card: SerialCard | null,
	grade: FsrsGrade,
	at: number,
	params: ScheduleParams
): { card: SerialCard; scheduledDays: number } {
	const engine = scheduler(params.retention, params.maxIntervalDays);
	const before = card ? toCard(card) : createEmptyCard(new Date(at));
	const result = engine.next(before, new Date(at), grade);
	const next = fromCard(result.card);
	const scheduledDays = Math.min(next.scheduledDays, examCapDays(params.examDate, at));
	return {
		card: { ...next, scheduledDays, due: at + scheduledDays * DAY_MS },
		scheduledDays
	};
}

/** The probability of recalling the card at `at`; 0 for a skill that was never reviewed. */
function referenceRecall(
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

const grades = fc.constantFrom<FsrsGrade>(1, 2, 3, 4);
const retentions = fc.constantFrom(0.8, 0.85, 0.9, 0.93, 0.95);
const maxima = fc.constantFrom(7, 30, 180, 36500);
const steps = fc.array(
	fc.record({
		grade: grades,
		/** Time since the previous review in milliseconds: from the same minute to over a year. */
		gap: fc.oneof(
			fc.integer({ min: 0, max: 3 * 3_600_000 }),
			fc.integer({ min: 0, max: 400 * DAY_MS })
		)
	}),
	{ minLength: 1, maxLength: 40 }
);

describe('the own FSRS equals ts-fsrs 6.0.1', () => {
	it('gives identical cards and due dates over random review sequences', () => {
		fc.assert(
			fc.property(
				steps,
				retentions,
				maxima,
				fc.integer({ min: 0, max: 86_400_000 }),
				fc.option(fc.integer({ min: 1, max: 700 }), { nil: null }),
				(sequence, retention, maxIntervalDays, start, examIn) => {
					const t0 = Date.UTC(2026, 0, 1) + start;
					const examDate =
						examIn === null ? null : new Date(t0 + examIn * DAY_MS).toISOString().slice(0, 10);
					const params: ScheduleParams = { retention, maxIntervalDays, examDate };
					let a: SerialCard | null = null;
					let b: SerialCard | null = null;
					let at = t0;
					for (const step of sequence) {
						at += step.gap;
						const mine = reviewCard(b, step.grade, at, params);
						const theirs = referenceReview(a, step.grade, at, params);
						expect(mine.card).toEqual(theirs.card);
						expect(mine.scheduledDays).toBe(theirs.scheduledDays);
						a = theirs.card;
						b = mine.card;
						const probe = at + 3 * DAY_MS + 1234;
						expect(predictedRecall(b, probe)).toBe(referenceRecall(a, probe, params));
						expect(predictedRecall(b, at)).toBe(referenceRecall(a, at, params));
					}
				}
			),
			{ numRuns: 600 }
		);
	});

	it('gives the same first intervals for every grade and retention', () => {
		for (const retention of [0.8, 0.85, 0.9, 0.95]) {
			for (const grade of [1, 2, 3, 4] as const) {
				const params: ScheduleParams = { retention, maxIntervalDays: 36500, examDate: null };
				const at = Date.UTC(2026, 5, 1, 9);
				expect(reviewCard(null, grade, at, params).card).toEqual(
					referenceReview(null, grade, at, params).card
				);
			}
		}
		expect(examCapDays(null, 0)).toBe(Infinity);
		expect(dayStart('2026-01-01')).toBeGreaterThan(0);
		expect(State.Review).toBe(2);
		expect(createEmptyCard(new Date(0)).reps).toBe(0);
	});
});
