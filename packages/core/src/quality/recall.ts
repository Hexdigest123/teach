import { retrievability } from '../schedule/fsrs';
import { MIN_REPORT_ANSWERS, pointsBetween } from './sample';

/** One scheduled check: the memory state the schedule had before it, and the grade it got. */
export interface ReviewOutcome {
	/** Stability before the review; null or 0 for a first review, which predicts nothing. */
	stabilityBefore: number | null;
	elapsedDays: number;
	/** FSRS grade 1 to 4; 1 (Again) is a failure. */
	grade: number;
}

export interface RecallBin {
	/** The bin holds predictions from `low` (inclusive) to `high`, in whole percent. */
	low: number;
	high: number;
	answers: number;
	/** Mean predicted recall and actual share recalled; null below the minimum. */
	predicted: number | null;
	actual: number | null;
	/** Actual minus predicted, in points; positive means the schedule is too pessimistic. */
	difference: number | null;
	verdict: 'calibrated' | 'off' | 'insufficient';
}

export interface RecallCalibration {
	answers: number;
	bins: RecallBin[];
	/** Mean absolute difference over the judged bins, weighted by answers, in points. */
	error: number | null;
}

export interface RecallOptions {
	minAnswers: number;
	/** Width of a bin, as a share. */
	binWidth: number;
	/** Points of difference a bin may show before it is flagged. */
	threshold: number;
}

export const defaultRecall: RecallOptions = {
	minAnswers: MIN_REPORT_ANSWERS,
	binWidth: 0.1,
	threshold: 10
};

/** The recall FSRS-6 predicted at the moment of the review; null for a first review. */
export const predictedAtReview = (review: ReviewOutcome): number | null =>
	review.stabilityBefore !== null && review.stabilityBefore > 0
		? retrievability(Math.max(review.elapsedDays, 0), review.stabilityBefore)
		: null;

/**
 * FSRS calibration: the recall the schedule predicted at the moment of each check, in bins,
 * against the share of those checks that were not failed (grade above Again). First reviews have
 * no prediction and stay out.
 */
export function recallCalibration(
	reviews: readonly ReviewOutcome[],
	options: RecallOptions = defaultRecall
): RecallCalibration {
	const count = Math.round(1 / options.binWidth);
	const sums = Array.from({ length: count }, () => ({ answers: 0, predicted: 0, recalled: 0 }));
	let answers = 0;
	for (const review of reviews) {
		const predicted = predictedAtReview(review);
		if (predicted === null) continue;
		const bin = sums[Math.min(count - 1, Math.floor(predicted / options.binWidth))]!;
		bin.answers += 1;
		bin.predicted += predicted;
		if (review.grade > 1) bin.recalled += 1;
		answers += 1;
	}
	let weighted = 0;
	let judged = 0;
	const bins = sums.map((sum, index): RecallBin => {
		const low = Math.round(index * options.binWidth * 100);
		const high = Math.round((index + 1) * options.binWidth * 100);
		if (sum.answers === 0 || sum.answers < options.minAnswers) {
			return {
				low,
				high,
				answers: sum.answers,
				predicted: null,
				actual: null,
				difference: null,
				verdict: 'insufficient'
			};
		}
		const predicted = sum.predicted / sum.answers;
		const actual = sum.recalled / sum.answers;
		const difference = pointsBetween(actual, predicted);
		weighted += Math.abs(difference) * sum.answers;
		judged += sum.answers;
		return {
			low,
			high,
			answers: sum.answers,
			predicted,
			actual,
			difference,
			verdict: Math.abs(difference) >= options.threshold ? 'off' : 'calibrated'
		};
	});
	return {
		answers,
		bins: bins.filter((bin) => bin.answers > 0),
		error: judged === 0 ? null : Math.round((weighted / judged) * 10) / 10
	};
}

/** One graded mock sitting: the band shown when it started and the share of points it got. */
export interface SittingOutcome {
	/** Whole percent of the exam's points. */
	low: number;
	high: number;
	expected: number;
	percent: number;
}

export interface BandCalibration {
	sittings: number;
	/** Shares of sittings below, within and above the band; null below the minimum. */
	below: number | null;
	within: number | null;
	above: number | null;
	/** Mean of result minus expected, in points; positive means the band was too pessimistic. */
	meanMiss: number | null;
	/** Mean distance between result and expected, in points. */
	meanAbsoluteMiss: number | null;
	verdict: 'calibrated' | 'off' | 'insufficient';
}

export interface BandOptions {
	minSittings: number;
	/** The share of results that should fall within the band. */
	minWithin: number;
}

export const defaultBand: BandOptions = { minSittings: MIN_REPORT_ANSWERS, minWithin: 0.5 };

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Readiness band against mock results over all graded sittings of a course: how often the result
 * fell below, within and above the band shown at the start, and how far it was from the expected
 * value. Flagged when fewer than `minWithin` of the results fell within the band.
 */
export function bandCalibration(
	sittings: readonly SittingOutcome[],
	options: BandOptions = defaultBand
): BandCalibration {
	const n = sittings.length;
	if (n === 0 || n < options.minSittings) {
		return {
			sittings: n,
			below: null,
			within: null,
			above: null,
			meanMiss: null,
			meanAbsoluteMiss: null,
			verdict: 'insufficient'
		};
	}
	let below = 0;
	let above = 0;
	let miss = 0;
	let absolute = 0;
	for (const s of sittings) {
		if (s.percent < s.low) below += 1;
		else if (s.percent > s.high) above += 1;
		miss += s.percent - s.expected;
		absolute += Math.abs(s.percent - s.expected);
	}
	const within = (n - below - above) / n;
	return {
		sittings: n,
		below: below / n,
		within,
		above: above / n,
		meanMiss: round1(miss / n),
		meanAbsoluteMiss: round1(absolute / n),
		verdict: within >= options.minWithin ? 'calibrated' : 'off'
	};
}
