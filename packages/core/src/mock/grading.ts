export type PartOutcome = 'correct' | 'incorrect' | 'partial' | 'inconclusive' | 'pending';

export interface PartInput {
	partId: string;
	points: number;
	outcome: PartOutcome;
	/** Between 0 and 1; the share of the points of a partial answer. */
	score: number | null;
	source: string | null;
}

export interface PartGrade {
	partId: string;
	points: number;
	/** Null while the part is not decided: the points are not counted, and the sitting is not final. */
	awarded: number | null;
	outcome: PartOutcome;
	source: string | null;
}

export interface SittingGrade {
	parts: PartGrade[];
	awarded: number;
	total: number;
	/** Percent of the total, to one decimal. */
	percent: number;
	/** Parts without a decision; the sitting is final when there are none. */
	open: number;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * The points of one part under the original scheme: all of them for a correct answer, none for a
 * wrong one, the share of the score for a partial one. A part that no source could decide
 * (inconclusive) or that is not yet checked (pending) gets no points and is counted as open.
 */
export function awardedPoints(
	part: Pick<PartInput, 'points' | 'outcome' | 'score'>
): number | null {
	switch (part.outcome) {
		case 'correct':
			return part.points;
		case 'incorrect':
			return 0;
		case 'partial':
			return round2(part.points * Math.min(1, Math.max(0, part.score ?? 0)));
		default:
			return null;
	}
}

/** Sums the points of a sitting. */
export function gradeSitting(parts: readonly PartInput[]): SittingGrade {
	const graded: PartGrade[] = parts.map((part) => ({
		partId: part.partId,
		points: part.points,
		awarded: awardedPoints(part),
		outcome: part.outcome,
		source: part.source
	}));
	const total = round2(parts.reduce((sum, part) => sum + part.points, 0));
	const awarded = round2(graded.reduce((sum, part) => sum + (part.awarded ?? 0), 0));
	return {
		parts: graded,
		awarded,
		total,
		percent: total > 0 ? Math.round((awarded / total) * 1000) / 10 : 0,
		open: graded.filter((part) => part.awarded === null).length
	};
}
