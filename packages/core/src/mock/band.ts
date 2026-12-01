import type { PolicyParams } from '../policy';
import { predictedRecall, type SerialCard } from '../schedule';

/** The constants of the band, from `policy.readiness`. */
export type ReadinessRules = Pick<
	PolicyParams['readiness'],
	| 'unreviewed_recall'
	| 'unreviewed_half_width'
	| 'min_half_width'
	| 'max_half_width'
	| 'thin_evidence_reps'
	| 'min_sittings_to_calibrate'
>;

/** One skill of an exam with the weight it has there (points or exam weight) and what is known of the learner. */
export interface BandSkill {
	weight: number;
	card: SerialCard | null;
	/** Conclusive checks that fed the card. */
	reps: number;
}

/** A readiness band in whole percent of the exam points. */
export interface ReadinessBand {
	low: number;
	high: number;
	/** The weighted predicted recall, between `low` and `high`. */
	expected: number;
	/** Skills with fewer than `thin_evidence_reps` reviews: the reason a band is wide. */
	thinSkills: number;
	skills: number;
}

/** How far a skill's predicted recall may be off: wide for little evidence, narrowing with reviews. */
export const halfWidthOf = (reps: number, rules: ReadinessRules): number =>
	Math.min(
		rules.max_half_width,
		Math.max(rules.min_half_width, rules.max_half_width / Math.sqrt(Math.max(reps, 1)))
	);

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/**
 * The readiness for an exam at `at`: the predicted recall of each skill weighted by what the exam
 * gives it, as a band whose width reflects how little is known. The edges are the weighted sums of
 * the per-skill edges, so correlated errors are not assumed away. Equal weights are used when no
 * skill has a weight. A skill never reviewed is assumed to give `unreviewed_recall`, not nothing,
 * plus or minus `unreviewed_half_width`.
 */
export function readinessBand(
	skills: readonly BandSkill[],
	at: number,
	rules: ReadinessRules
): ReadinessBand {
	if (skills.length === 0) return { low: 0, high: 100, expected: 0, thinSkills: 0, skills: 0 };
	const weighted = skills.reduce((sum, skill) => sum + Math.max(skill.weight, 0), 0);
	let low = 0;
	let high = 0;
	let expected = 0;
	let thinSkills = 0;
	for (const skill of skills) {
		const weight = weighted > 0 ? Math.max(skill.weight, 0) / weighted : 1 / skills.length;
		const seen = skill.card !== null && skill.card.lastReview !== null;
		const centre = seen ? predictedRecall(skill.card, at) : rules.unreviewed_recall;
		const half = seen ? halfWidthOf(skill.reps, rules) : rules.unreviewed_half_width;
		if (!seen || skill.reps < rules.thin_evidence_reps) thinSkills += 1;
		low += weight * clamp01(centre - half);
		high += weight * clamp01(centre + half);
		expected += weight * centre;
	}
	return {
		low: Math.floor(low * 100),
		high: Math.ceil(high * 100),
		expected: Math.round(expected * 100),
		thinSkills,
		skills: skills.length
	};
}

export type BandPosition = 'below' | 'within' | 'above';

export interface BandComparison {
	position: BandPosition;
	/** Percentage points outside the band; 0 within it. Negative below. */
	outside: number;
	/** The result minus the centre of the band, in percentage points. */
	fromExpected: number;
}

/** Where the result of a sitting, in percent of the points, lies against the band predicted for it. */
export function compareBand(
	band: Pick<ReadinessBand, 'low' | 'high' | 'expected'>,
	percent: number
): BandComparison {
	const position: BandPosition =
		percent < band.low ? 'below' : percent > band.high ? 'above' : 'within';
	const outside =
		position === 'below' ? percent - band.low : position === 'above' ? percent - band.high : 0;
	return { position, outside, fromExpected: percent - band.expected };
}

export interface BandOutcome {
	expected: number;
	percent: number;
}

export interface CalibratedBand extends ReadinessBand {
	/** The band was shifted by the misses of earlier sittings. */
	calibrated: boolean;
	/** Graded sittings the shift could read, and how many it needs. */
	sittings: number;
	sittingsNeeded: number;
}

/**
 * The band once the learner has sat mock exams: shifted by the mean miss of the earlier
 * predictions (result minus expectation), but only from `min_sittings_to_calibrate` graded
 * sittings on; before that the band is returned as it is and marked not calibrated. The width
 * stays, because a few sittings say little about how wrong the next prediction will be; it grows
 * by the spread of the misses when there are two or more.
 */
export function calibratedBand(
	band: ReadinessBand,
	history: readonly BandOutcome[],
	rules: Pick<ReadinessRules, 'min_sittings_to_calibrate'>
): CalibratedBand {
	const needed = Math.max(rules.min_sittings_to_calibrate, 1);
	const meta = { sittings: history.length, sittingsNeeded: needed };
	if (history.length < needed) return { ...band, calibrated: false, ...meta };
	const misses = history.map((entry) => entry.percent - entry.expected);
	const bias = misses.reduce((sum, miss) => sum + miss, 0) / misses.length;
	const spread =
		misses.length > 1
			? Math.sqrt(misses.reduce((sum, miss) => sum + (miss - bias) ** 2, 0) / (misses.length - 1))
			: 0;
	const shift = (value: number) => Math.min(100, Math.max(0, Math.round(value + bias)));
	return {
		...band,
		low: Math.min(100, Math.max(0, Math.floor(band.low + bias - spread))),
		high: Math.min(100, Math.max(0, Math.ceil(band.high + bias + spread))),
		expected: shift(band.expected),
		calibrated: true,
		...meta
	};
}
