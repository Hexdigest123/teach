import type { Assessment } from './assess';
import { outcomeOfPoints, type Rubric } from './rubric';

export type AiOutcome = 'correct' | 'partial' | 'incorrect' | 'inconclusive';

export interface AiVerdict {
	outcome: AiOutcome;
	/** Share of the points, between 0 and 1; null when the two assessments disagree. */
	score: number | null;
	/** The two assessments agree on pass or fail. */
	agreed: boolean;
	/** The points of the verdict: the lower of the two, so that neither is trusted beyond the other. */
	points: number | null;
}

/**
 * The `ai` verdict from two independent assessments. When they disagree on pass or fail the
 * verdict is `inconclusive`: it never decides, and never passes. When they agree, the outcome
 * follows the lower of the two point totals.
 */
export function combineAssessments(
	rubric: Rubric,
	first: Assessment,
	second: Assessment
): AiVerdict {
	if (first.passed !== second.passed) {
		return { outcome: 'inconclusive', score: null, agreed: false, points: null };
	}
	const points = Math.min(first.points, second.points);
	return {
		outcome: outcomeOfPoints(rubric, points),
		score: rubric.totalPoints === 0 ? 0 : points / rubric.totalPoints,
		agreed: true,
		points
	};
}

export interface SelfVerdict {
	outcome: 'correct' | 'partial' | 'incorrect';
	score: number;
	points: number;
	/** The ticked criteria that exist in the rubric. */
	ticked: string[];
}

/** The learner's own verdict from the criteria they ticked. Ids that are not in the rubric count for nothing. */
export function selfVerdict(rubric: Rubric, ticked: readonly string[]): SelfVerdict {
	const wanted = new Set(ticked);
	const met = rubric.criteria.filter((criterion) => wanted.has(criterion.id));
	const points = met.reduce((sum, criterion) => sum + criterion.points, 0);
	return {
		outcome: outcomeOfPoints(rubric, points),
		score: rubric.totalPoints === 0 ? 0 : points / rubric.totalPoints,
		points,
		ticked: met.map((criterion) => criterion.id)
	};
}
