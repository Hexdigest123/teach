import { describe, expect, it } from 'vitest';
import { POLICY_V1, POLICY_V2 } from '../policy';
import { DAY_MS, reviewCard, scheduleParams, type SerialCard } from '../schedule';
import {
	calibratedBand,
	calibrationReport,
	compareBand,
	deadlineOf,
	deviatingSkills,
	gradeSitting,
	readinessBand,
	remainingMs,
	sittingState
} from './index';

const params = scheduleParams(POLICY_V1);
const rules = POLICY_V1.readiness;
const T0 = Date.UTC(2026, 5, 1, 9, 0, 0);

/** A card reviewed `n` times, one review a day, all good. */
function cardAfter(reviews: number): SerialCard {
	let card: SerialCard | null = null;
	for (let i = 0; i < reviews; i += 1) card = reviewCard(card, 3, T0 + i * DAY_MS, params).card;
	return card!;
}

describe('the readiness band', () => {
	it('is wide when nothing is known and narrows with evidence', () => {
		const unseen = readinessBand([{ weight: 1, card: null, reps: 0 }], T0, rules);
		const seen = readinessBand(
			[{ weight: 1, card: cardAfter(8), reps: 8 }],
			T0 + 8 * DAY_MS,
			rules
		);
		expect(unseen.high - unseen.low).toBeGreaterThanOrEqual(50);
		expect(unseen.thinSkills).toBe(1);
		expect(seen.high - seen.low).toBeLessThan(unseen.high - unseen.low);
		expect(seen.thinSkills).toBe(0);
	});

	it('weighs skills by their share of the exam', () => {
		const strong = { card: cardAfter(8), reps: 8 };
		const unseen = { card: null, reps: 0 };
		const at = T0 + 8 * DAY_MS;
		const heavyOnStrong = readinessBand(
			[
				{ weight: 9, ...strong },
				{ weight: 1, ...unseen }
			],
			at,
			rules
		);
		const heavyOnUnseen = readinessBand(
			[
				{ weight: 1, ...strong },
				{ weight: 9, ...unseen }
			],
			at,
			rules
		);
		expect(heavyOnStrong.expected).toBeGreaterThan(heavyOnUnseen.expected);
	});

	it('lets recall decay with the time until the sitting', () => {
		const skills = [{ weight: 1, card: cardAfter(4), reps: 4 }];
		const soon = readinessBand(skills, T0 + 4 * DAY_MS, rules);
		const later = readinessBand(skills, T0 + 120 * DAY_MS, rules);
		expect(later.expected).toBeLessThan(soon.expected);
	});

	it('keeps the band within 0 to 100 and around the expectation', () => {
		for (let n = 0; n <= 12; n += 3) {
			const band = readinessBand(
				[
					{ weight: 2, card: n === 0 ? null : cardAfter(n), reps: n },
					{ weight: 0, card: null, reps: 0 }
				],
				T0 + n * DAY_MS,
				rules
			);
			expect(band.low).toBeGreaterThanOrEqual(0);
			expect(band.high).toBeLessThanOrEqual(100);
			expect(band.low).toBeLessThanOrEqual(band.expected);
			expect(band.expected).toBeLessThanOrEqual(band.high);
		}
	});

	it('uses equal weights when no skill has one, and says nothing narrow about an empty exam', () => {
		const same = readinessBand(
			[
				{ weight: 0, card: null, reps: 0 },
				{ weight: 0, card: null, reps: 0 }
			],
			T0,
			rules
		);
		expect(same.expected).toBe(25);
		expect(readinessBand([], T0, rules)).toMatchObject({ low: 0, high: 100 });
	});

	it('reads its constants from the policy', () => {
		const unseen = [{ weight: 1, card: null, reps: 0 }];
		const hopeful = { ...rules, unreviewed_recall: 0.5, unreviewed_half_width: 0.1 };
		expect(readinessBand(unseen, T0, hopeful)).toMatchObject({ low: 40, high: 60, expected: 50 });
		const seen = [{ weight: 1, card: cardAfter(3), reps: 3 }];
		expect(readinessBand(seen, T0 + 3 * DAY_MS, rules).thinSkills).toBe(0);
		expect(
			readinessBand(seen, T0 + 3 * DAY_MS, { ...rules, thin_evidence_reps: 4 }).thinSkills
		).toBe(1);
	});
});

describe('comparing the result with the band', () => {
	const band = { low: 40, high: 60, expected: 50 };
	it('places the result below, within or above', () => {
		expect(compareBand(band, 30)).toEqual({ position: 'below', outside: -10, fromExpected: -20 });
		expect(compareBand(band, 55)).toEqual({ position: 'within', outside: 0, fromExpected: 5 });
		expect(compareBand(band, 75)).toEqual({ position: 'above', outside: 15, fromExpected: 25 });
	});

	it('shifts the band by the earlier misses', () => {
		const shifted = calibratedBand(
			{ ...band, thinSkills: 0, skills: 3 },
			[{ expected: 50, percent: 40 }],
			POLICY_V1.readiness
		);
		expect(shifted).toMatchObject({ low: 30, high: 50, expected: 40, calibrated: true });
		expect(
			calibratedBand({ ...band, thinSkills: 0, skills: 3 }, [], POLICY_V1.readiness)
		).toMatchObject({ ...band, calibrated: false });
	});

	it('shifts only after min_sittings_to_calibrate graded sittings', () => {
		const base = { ...band, thinSkills: 0, skills: 3 };
		const one = calibratedBand(base, [{ expected: 50, percent: 40 }], POLICY_V2.readiness);
		expect(one).toMatchObject({ ...band, calibrated: false, sittings: 1, sittingsNeeded: 2 });
		const two = calibratedBand(
			base,
			[
				{ expected: 50, percent: 40 },
				{ expected: 50, percent: 44 }
			],
			POLICY_V2.readiness
		);
		expect(two).toMatchObject({ expected: 42, calibrated: true, sittings: 2 });
		expect(two.low).toBeLessThan(32);
	});
});

describe('grading a sitting', () => {
	it('sums the points per part under the original scheme', () => {
		const grade = gradeSitting([
			{ partId: 'a', points: 4, outcome: 'correct', score: 1, source: 'cas' },
			{ partId: 'b', points: 6, outcome: 'partial', score: 0.5, source: 'cas' },
			{ partId: 'c', points: 2, outcome: 'incorrect', score: 0, source: 'key' }
		]);
		expect(grade.parts.map((part) => part.awarded)).toEqual([4, 3, 0]);
		expect(grade).toMatchObject({ awarded: 7, total: 12, percent: 58.3, open: 0 });
	});

	it('counts a part nobody decided as open and gives it no points', () => {
		const grade = gradeSitting([
			{ partId: 'a', points: 5, outcome: 'correct', score: 1, source: 'cas' },
			{ partId: 'b', points: 5, outcome: 'inconclusive', score: null, source: null },
			{ partId: 'c', points: 5, outcome: 'pending', score: null, source: null }
		]);
		expect(grade).toMatchObject({ awarded: 5, total: 15, open: 2 });
	});

	it('handles an exam without parts', () => {
		expect(gradeSitting([])).toMatchObject({ awarded: 0, total: 0, percent: 0, open: 0 });
	});
});

describe('the clock of a sitting', () => {
	const deadlineAt = deadlineOf(T0, 90);
	it('ends the duration after the start', () => {
		expect(deadlineAt - T0).toBe(90 * 60_000);
		expect(sittingState({ deadlineAt, submittedAt: null }, deadlineAt - 1)).toBe('open');
		expect(sittingState({ deadlineAt, submittedAt: null }, deadlineAt)).toBe('expired');
		expect(sittingState({ deadlineAt, submittedAt: T0 + 1 }, deadlineAt + 5)).toBe('submitted');
		expect(remainingMs(deadlineAt, deadlineAt + 5)).toBe(0);
		expect(remainingMs(deadlineAt, T0)).toBe(90 * 60_000);
	});
});

describe('the calibration report', () => {
	const counts = (attempts: number, correct: number) => ({ attempts, correct });
	const report = calibrationReport([
		{ skillId: 'aligned', variants: counts(20, 14), exam: counts(10, 7) },
		{ skillId: 'easy', variants: counts(20, 18), exam: counts(10, 5) },
		{ skillId: 'hard', variants: counts(20, 6), exam: counts(10, 8) },
		{ skillId: 'thin', variants: counts(20, 20), exam: counts(2, 0) },
		{ skillId: 'no-exam', variants: counts(20, 20), exam: counts(0, 0) }
	]);

	it('names the skills whose variants are easier or harder than the exam tasks', () => {
		const names = deviatingSkills(report).map((row) => [row.skillId, row.deviation]);
		expect(names).toEqual([
			['hard', 'variants_harder'],
			['easy', 'variants_easier']
		]);
	});

	it('does not judge a skill on too few attempts, and lists it last', () => {
		expect(report.slice(-2).map((row) => row.deviation)).toEqual(['insufficient', 'insufficient']);
		expect(report.find((row) => row.skillId === 'thin')?.gap).toBe(100);
		expect(report.find((row) => row.skillId === 'no-exam')?.gap).toBeNull();
		expect(report.find((row) => row.skillId === 'aligned')?.deviation).toBe('aligned');
	});

	it('reports the gap in percentage points', () => {
		expect(report.find((row) => row.skillId === 'easy')?.gap).toBe(40);
	});
});
