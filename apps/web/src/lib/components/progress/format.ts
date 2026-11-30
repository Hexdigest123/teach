/** Fewer checks than this and a number is shown with a note that it rests on little evidence. */
export const LITTLE_EVIDENCE = 5;

const EPSILON = 1e-9;

/**
 * A share as whole percent, cut and not rounded: 0.699 is 69, so that a number never reads
 * better than the evidence.
 */
export const percentOf = (share: number): number => Math.floor(share * 100 + EPSILON);

/** A signed gap in whole points, cut toward zero. */
export const pointsOf = (gap: number): number =>
	Math.trunc(gap * 100 + (gap < 0 ? -EPSILON : EPSILON));

/** Within this many points the stated confidence and the result count as matching (03). */
export const CALIBRATED_WITHIN_POINTS = 10;

export type CalibrationReading = 'none' | 'matching' | 'over' | 'under';

export function readCalibration(gap: number | null): {
	reading: CalibrationReading;
	points: number;
} {
	if (gap === null) return { reading: 'none', points: 0 };
	const points = pointsOf(gap);
	if (Math.abs(points) <= CALIBRATED_WITHIN_POINTS) return { reading: 'matching', points };
	return { reading: points > 0 ? 'over' : 'under', points: Math.abs(points) };
}

export const isLittleEvidence = (n: number): boolean => n > 0 && n < LITTLE_EVIDENCE;
