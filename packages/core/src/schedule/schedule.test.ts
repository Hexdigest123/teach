import { describe, expect, it } from 'vitest';
import { goldenCases } from './fsrs.golden';
import { POLICY_V1 } from '../policy';
import {
	DAY_MS,
	dayInZone,
	dayStart,
	dayDistance,
	examCapDays,
	expectedSeconds,
	gradeCheck,
	median,
	predictedRecall,
	reviewCard,
	scheduleParams,
	type GradeInput,
	type SerialCard
} from './index';

const at = Date.UTC(2026, 2, 1, 9, 0, 0);
const open = scheduleParams(POLICY_V1);

describe('FSRS-6', () => {
	it('schedules a new card in whole days and grows the interval', () => {
		let card: SerialCard | null = null;
		let now = at;
		const intervals: number[] = [];
		for (let i = 0; i < 4; i++) {
			const reviewed = reviewCard(card, 3, now, open);
			intervals.push(reviewed.scheduledDays);
			card = reviewed.card;
			now = card.due;
		}
		expect(intervals[0]).toBeGreaterThanOrEqual(1);
		expect(intervals).toEqual([...intervals].sort((a, b) => a - b));
		expect(Math.max(...intervals)).toBeLessThanOrEqual(180);
	});

	it('is deterministic: the same reviews give the same card', () => {
		const run = () => {
			let card: SerialCard | null = null;
			let now = at;
			for (const grade of [3, 3, 1, 3, 4, 2] as const) {
				card = reviewCard(card, grade, now, open).card;
				now = card.due;
			}
			return card;
		};
		expect(run()).toEqual(run());
	});

	it('an Again lowers the stability and counts a lapse', () => {
		const first = reviewCard(null, 3, at, open);
		const second = reviewCard(first.card, 3, first.card.due, open);
		const failed = reviewCard(second.card, 1, second.card.due, open);
		expect(failed.card.stability).toBeLessThan(second.card.stability);
		expect(failed.card.lapses).toBe(1);
		expect(failed.scheduledDays).toBeLessThan(second.scheduledDays);
	});

	it('predicts recall that falls with time and is 0 for an unreviewed skill', () => {
		const card = reviewCard(null, 3, at, open).card;
		const soon = predictedRecall(card, at + DAY_MS);
		const later = predictedRecall(card, at + 30 * DAY_MS);
		expect(soon).toBeGreaterThan(later);
		expect(soon).toBeLessThanOrEqual(1);
		expect(predictedRecall(null, at)).toBe(0);
	});
});

describe('maximum interval and exam cap', () => {
	it('never exceeds the maximum interval of the policy', () => {
		let card: SerialCard | null = null;
		let now = at;
		for (let i = 0; i < 12; i++) {
			const reviewed = reviewCard(card, 4, now, open);
			expect(reviewed.scheduledDays).toBeLessThanOrEqual(POLICY_V1.schedule.max_interval_days);
			card = reviewed.card;
			now = card.due;
		}
	});

	it('cuts every interval before the exam', () => {
		const exam = '2026-03-20';
		const params = scheduleParams(POLICY_V1, { examDate: exam });
		let card: SerialCard | null = null;
		let now = at;
		for (let i = 0; i < 8; i++) {
			const reviewed = reviewCard(card, 4, now, params);
			expect(reviewed.card.due).toBeLessThan(dayStart(exam));
			card = reviewed.card;
			now = Math.min(card.due, dayStart(exam) - 1);
		}
	});

	it('gives interval 0 on the eve of the exam and after it', () => {
		expect(examCapDays('2026-03-02', Date.UTC(2026, 2, 1, 9))).toBe(0);
		expect(examCapDays('2026-03-02', Date.UTC(2026, 2, 5))).toBe(0);
		expect(examCapDays('2026-03-04', Date.UTC(2026, 2, 1, 9))).toBe(2);
		expect(examCapDays(null, at)).toBe(Infinity);
	});

	it('keeps stability as the library computed it when it caps the wait', () => {
		const free = reviewCard(null, 4, at, open);
		const capped = reviewCard(null, 4, at, scheduleParams(POLICY_V1, { examDate: '2026-03-03' }));
		expect(capped.card.stability).toBe(free.card.stability);
		expect(capped.scheduledDays).toBeLessThan(free.scheduledDays);
	});

	it('clamps the target retention to the range of the policy', () => {
		expect(scheduleParams(POLICY_V1, { targetRetention: 0.99 }).retention).toBe(0.95);
		expect(scheduleParams(POLICY_V1, { targetRetention: 0.5 }).retention).toBe(0.8);
		expect(scheduleParams(POLICY_V1, { targetRetention: null }).retention).toBe(0.9);
	});

	it('a higher retention gives shorter intervals', () => {
		const low = reviewCard(null, 3, at, scheduleParams(POLICY_V1, { targetRetention: 0.8 }));
		const high = reviewCard(null, 3, at, scheduleParams(POLICY_V1, { targetRetention: 0.95 }));
		const later = (retention: number, first: SerialCard) =>
			reviewCard(first, 3, first.due, scheduleParams(POLICY_V1, { targetRetention: retention }))
				.scheduledDays;
		expect(later(0.8, low.card)).toBeGreaterThan(later(0.95, high.card));
	});
});

describe('grade mapping', () => {
	const base: GradeInput = {
		outcome: 'correct',
		confidence: 3,
		durationMs: 60_000,
		expectedSeconds: 60
	};
	const grade = (changes: Partial<GradeInput>) => gradeCheck({ ...base, ...changes }, POLICY_V1);

	it('maps incorrect, partial and skipped answers to Again', () => {
		expect(grade({ outcome: 'incorrect' })).toBe(1);
		expect(grade({ outcome: 'partial' })).toBe(1);
		expect(grade({ outcome: 'incorrect', confidence: 1, durationMs: null })).toBe(1);
	});

	it('gives no grade for an inconclusive or pending outcome', () => {
		expect(grade({ outcome: 'inconclusive' })).toBeNull();
		expect(grade({ outcome: 'pending' })).toBeNull();
	});

	it('maps a correct answer with low confidence to Hard', () => {
		expect(grade({ confidence: 1 })).toBe(2);
		expect(grade({ confidence: 2 })).toBe(2);
	});

	it('maps a correct answer slower than twice the expected time to Hard', () => {
		expect(grade({ durationMs: 121_000 })).toBe(2);
		expect(grade({ durationMs: 120_000 })).toBe(3);
	});

	it('maps a certain and fast correct answer to Easy, otherwise Good', () => {
		expect(grade({ confidence: 4, durationMs: 29_000 })).toBe(4);
		expect(grade({ confidence: 4, durationMs: 30_000 })).toBe(3);
		expect(grade({ confidence: 3, durationMs: 10_000 })).toBe(3);
		expect(grade({ confidence: 4, durationMs: null })).toBe(3);
		expect(grade({ confidence: null })).toBe(3);
	});

	it('uses the own median once enough attempts exist', () => {
		expect(expectedSeconds(POLICY_V1, [10, 20, 30, 40], 60)).toBe(60);
		expect(expectedSeconds(POLICY_V1, [10, 20, 30, 40, 50], 60)).toBe(30);
		expect(median([1, 3])).toBe(2);
		expect(median([])).toBeNull();
	});
});

describe('days', () => {
	it('counts calendar days and rejects non-days', () => {
		expect(dayDistance('2026-02-27', '2026-03-02')).toBe(3);
		expect(dayDistance('2026-03-02', '2026-02-27')).toBe(-3);
		expect(() => dayStart('2026-02-30')).toThrow(RangeError);
		expect(() => dayStart('yesterday')).toThrow(RangeError);
	});

	it('names the day in a time zone', () => {
		const instant = Date.UTC(2026, 0, 5, 23, 30);
		expect(dayInZone(instant, 'Europe/Berlin')).toBe('2026-01-06');
		expect(dayInZone(instant, 'America/Los_Angeles')).toBe('2026-01-05');
		expect(dayInZone(instant, 'Not/AZone')).toBe('2026-01-05');
	});
});

describe('golden fixtures from ts-fsrs 6.0.1', () => {
	it.each(goldenCases.map((c, index) => [index, c] as const))(
		'case %i reproduces the library cards, due dates and recall',
		(_index, golden) => {
			const params = {
				retention: golden.retention,
				maxIntervalDays: golden.maxIntervalDays,
				examDate: null
			};
			let card: SerialCard | null = null;
			for (const step of golden.steps) {
				const reviewed = reviewCard(card, step.grade, step.at, params);
				card = reviewed.card;
				expect(card.stability).toBe(step.stability);
				expect(card.difficulty).toBe(step.difficulty);
				expect(card.scheduledDays).toBe(step.scheduledDays);
				expect(card.due).toBe(step.due);
				expect(card.reps).toBe(step.reps);
				expect(card.lapses).toBe(step.lapses);
				expect(predictedRecall(card, step.at + 3 * DAY_MS + 5000)).toBe(step.recallThreeDaysLater);
			}
		}
	);
});
