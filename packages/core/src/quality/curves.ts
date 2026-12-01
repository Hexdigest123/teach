import type { Opportunity } from './replay';
import { MIN_REPORT_ANSWERS, shareOf, type Tally } from './sample';

export interface CurvePoint {
	opportunity: number;
	answers: number;
	/** Null below the minimum of answers. */
	errorRate: number | null;
}

/** `flat`: the error rate does not fall with practice: a candidate to split or merge. */
export type CurveVerdict = 'falling' | 'flat' | 'insufficient';

export interface SkillCurve {
	skillId: string;
	points: CurvePoint[];
	/** Error rates at the first and the last opportunity with enough answers. */
	firstErrorRate: number | null;
	lastErrorRate: number | null;
	/** Fall of the fitted error rate from the first to the last judged opportunity, in points. */
	drop: number | null;
	verdict: CurveVerdict;
}

export interface CurveOptions {
	/** Answers an opportunity needs to be part of the curve. */
	minAnswers: number;
	/** Opportunities with enough answers a curve needs to be judged. */
	minPoints: number;
	/** Opportunities beyond this are not drawn: few learners get there. */
	maxOpportunity: number;
	/** Points the fitted error rate must fall to count as falling. */
	minDrop: number;
}

export const defaultCurves: CurveOptions = {
	minAnswers: MIN_REPORT_ANSWERS,
	minPoints: 3,
	maxOpportunity: 10,
	minDrop: 5
};

/** Least squares slope of `y` over `x`, each point weighted. */
function weightedSlope(points: readonly { x: number; y: number; w: number }[]): number {
	const total = points.reduce((sum, p) => sum + p.w, 0);
	const meanX = points.reduce((sum, p) => sum + p.w * p.x, 0) / total;
	const meanY = points.reduce((sum, p) => sum + p.w * p.y, 0) / total;
	let num = 0;
	let den = 0;
	for (const p of points) {
		num += p.w * (p.x - meanX) * (p.y - meanY);
		den += p.w * (p.x - meanX) ** 2;
	}
	return den === 0 ? 0 : num / den;
}

/**
 * Learning curves: per skill the error rate at the learners' first, second, ... task on it. A
 * skill whose curve does not fall (a weighted straight line through the opportunities with enough
 * answers loses less than `minDrop` points between the first and the last of them) is flagged:
 * the skill may be several skills in one (split it) or no separate skill at all (merge it). The
 * flat skills come first, then the falling ones, then those that cannot be judged.
 */
export function learningCurves(
	opportunities: readonly Opportunity[],
	skillIds: readonly string[],
	options: CurveOptions = defaultCurves
): SkillCurve[] {
	const bySkill = new Map<string, Map<number, Tally>>(skillIds.map((id) => [id, new Map()]));
	for (const o of opportunities) {
		if (o.opportunity > options.maxOpportunity) continue;
		const curve = bySkill.get(o.skillId);
		if (!curve) continue;
		const tally = curve.get(o.opportunity) ?? { answers: 0, hits: 0 };
		tally.answers += 1;
		if (o.error) tally.hits += 1;
		curve.set(o.opportunity, tally);
	}
	const rows = [...bySkill].map(([skillId, curve]): SkillCurve => {
		const points = [...curve]
			.sort(([a], [b]) => a - b)
			.map(([opportunity, tally]) => ({
				opportunity,
				answers: tally.answers,
				errorRate: shareOf(tally, options.minAnswers)
			}));
		const judged = points.filter((p) => p.errorRate !== null);
		const firstErrorRate = judged[0]?.errorRate ?? null;
		const lastErrorRate = judged.at(-1)?.errorRate ?? null;
		if (judged.length < options.minPoints) {
			return {
				skillId,
				points,
				firstErrorRate,
				lastErrorRate,
				drop: null,
				verdict: 'insufficient'
			};
		}
		const slope = weightedSlope(
			judged.map((p) => ({ x: p.opportunity, y: p.errorRate!, w: p.answers }))
		);
		const span = judged.at(-1)!.opportunity - judged[0]!.opportunity;
		const drop = Math.round(-slope * span * 1000) / 10;
		return {
			skillId,
			points,
			firstErrorRate,
			lastErrorRate,
			drop,
			verdict: drop >= options.minDrop ? 'falling' : 'flat'
		};
	});
	const rank = { flat: 0, falling: 1, insufficient: 2 } as const;
	return rows.sort((a, b) => rank[a.verdict] - rank[b.verdict] || (a.skillId < b.skillId ? -1 : 1));
}
