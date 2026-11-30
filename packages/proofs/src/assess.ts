import { locateQuote } from './quote';
import { outcomeOfPoints, type Rubric } from './rubric';

/** What a grader says about one criterion. The model's claim, not yet a fact. */
export interface RawCriterion {
	id: string;
	met: boolean;
	quote: string | null;
}

export type NotAwardedReason = 'not_met' | 'no_quote' | 'quote_not_found' | 'not_assessed';

export interface CriterionResult {
	id: string;
	points: number;
	awarded: boolean;
	/** What the grader claimed, before the quote was checked. */
	claimed: boolean;
	/** The quote as found in the answer (the answer's own characters), only when it was verified. */
	quote: string | null;
	start: number | null;
	end: number | null;
	reason: NotAwardedReason | null;
}

export interface Assessment {
	criteria: CriterionResult[];
	points: number;
	totalPoints: number;
	/** Pass or fail against the pass mark of the rubric. */
	passed: boolean;
	outcome: 'correct' | 'partial' | 'incorrect';
}

/**
 * Turns what a grader claimed into what counts. A criterion is awarded only when the grader says
 * it is met AND its quote is a verbatim passage of the learner's text, which this code checks.
 * A criterion that is missing from the grader's reply, or named twice, is handled strictly: the
 * first mention counts, and the missing ones are not awarded. Ids that are not in the rubric are
 * ignored.
 */
export function scoreAssessment(
	rubric: Rubric,
	answer: string,
	raw: readonly RawCriterion[]
): Assessment {
	const claims = new Map<string, RawCriterion>();
	for (const entry of raw) if (!claims.has(entry.id)) claims.set(entry.id, entry);

	const criteria = rubric.criteria.map((criterion): CriterionResult => {
		const claim = claims.get(criterion.id);
		const base = { id: criterion.id, points: criterion.points };
		if (!claim) {
			return {
				...base,
				awarded: false,
				claimed: false,
				quote: null,
				start: null,
				end: null,
				reason: 'not_assessed'
			};
		}
		if (!claim.met) {
			return {
				...base,
				awarded: false,
				claimed: false,
				quote: null,
				start: null,
				end: null,
				reason: 'not_met'
			};
		}
		const found = typeof claim.quote === 'string' ? locateQuote(answer, claim.quote) : null;
		if (!found) {
			return {
				...base,
				awarded: false,
				claimed: true,
				quote: null,
				start: null,
				end: null,
				reason: claim.quote === null || claim.quote.trim() === '' ? 'no_quote' : 'quote_not_found'
			};
		}
		return {
			...base,
			awarded: true,
			claimed: true,
			quote: answer.slice(found.start, found.end),
			start: found.start,
			end: found.end,
			reason: null
		};
	});
	const points = criteria.reduce((sum, c) => sum + (c.awarded ? c.points : 0), 0);
	return {
		criteria,
		points,
		totalPoints: rubric.totalPoints,
		passed: points >= rubric.passPoints,
		outcome: outcomeOfPoints(rubric, points)
	};
}

/** An answer that is empty or too short: zero by rule, and no model was asked. */
export function zeroAssessment(rubric: Rubric): Assessment {
	return {
		criteria: rubric.criteria.map((criterion) => ({
			id: criterion.id,
			points: criterion.points,
			awarded: false,
			claimed: false,
			quote: null,
			start: null,
			end: null,
			reason: 'not_assessed'
		})),
		points: 0,
		totalPoints: rubric.totalPoints,
		passed: false,
		outcome: 'incorrect'
	};
}
