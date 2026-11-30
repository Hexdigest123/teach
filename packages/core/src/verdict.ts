import {
	AI_AND_SELF,
	type AttemptOutcome,
	type OutcomeSource,
	type VerdictOutcome,
	type VerdictSource
} from './learning';
import { deterministicSources, type PolicyParams } from './policy';

/** What resolution needs of a verdict. */
export interface VerdictInput {
	source: VerdictSource;
	outcome: VerdictOutcome;
	/** Credit between 0 and 1 where the checker gives partial credit. */
	score?: number | null;
}

/**
 * Which verdicts decide, and how. Kept as plain data so that a policy change decides it:
 * `lean` joins `deterministic` once its gate is passed, and until then counts like `ai`.
 */
export type ResolutionRules = Pick<PolicyParams, 'resolution'>;

/** The order in which agreeing deterministic sources are named as the source of the outcome. */
const sourcePrecedence: readonly VerdictSource[] = ['cas', 'tests', 'lean', 'key'];

export interface Resolution {
	/** Never `pending`: resolving with no verdict at all gives `inconclusive`. */
	outcome: Exclude<AttemptOutcome, 'pending'>;
	/** Null when the outcome is `inconclusive`: nothing decided it. */
	source: OutcomeSource | null;
	/** The verdict sources that carry the outcome, in the order they are named. */
	sources: VerdictSource[];
	/** The score of the deciding verdict, when there is one. */
	score: number | null;
	/** Two deterministic verdicts disagree. The item is flagged automatically. */
	conflict: boolean;
}

/** The order in which the sources of an `ai+self` outcome are listed, whatever the order of the verdicts. */
const aiAndSelfOrder: readonly VerdictSource[] = ['ai', 'lean', 'self'];

const inconclusive = (conflict = false): Resolution => ({
	outcome: 'inconclusive',
	source: null,
	sources: [],
	score: null,
	conflict
});

/** The last verdict of each source: a later verdict of the same source corrects the earlier one. */
function latestPerSource(verdicts: readonly VerdictInput[]): Map<VerdictSource, VerdictInput> {
	const latest = new Map<VerdictSource, VerdictInput>();
	for (const verdict of verdicts) latest.set(verdict.source, verdict);
	return latest;
}

const conclusive = (verdict: VerdictInput) => verdict.outcome !== 'inconclusive';

function smallestScore(verdicts: readonly VerdictInput[]): number | null {
	let smallest: number | null = null;
	for (const { score } of verdicts) {
		if (typeof score === 'number' && Number.isFinite(score)) {
			smallest = smallest === null ? score : Math.min(smallest, score);
		}
	}
	return smallest;
}

/**
 * Turns the verdicts of one attempt into its outcome, as in docs/07-verification.md.
 * `verdicts` run from the oldest to the newest.
 *
 * 1. A conclusive deterministic verdict decides. Deterministic verdicts that disagree make the
 *    outcome `inconclusive` and set `conflict`. A deterministic verdict that is itself
 *    inconclusive decides nothing and the attempt falls through to the next rule.
 * 2. Otherwise an `ai` and a `self` verdict that agree decide, as `ai+self`. Until its gate is
 *    passed a `lean` verdict counts as an `ai` verdict; all of those must agree.
 * 3. Otherwise the outcome is `inconclusive`, which is never a pass.
 *
 * The later verdict of a source replaces its earlier ones, so a corrected verdict is simply added.
 * Pure: the same verdicts always give the same resolution, whatever their order across sources.
 */
export function resolveOutcome(
	verdicts: readonly VerdictInput[],
	rules: ResolutionRules
): Resolution {
	const deterministic = new Set(deterministicSources(rules));
	const latest = [...latestPerSource(verdicts).values()];

	const deciding = latest.filter(
		(verdict) => deterministic.has(verdict.source) && conclusive(verdict)
	);
	if (deciding.length > 0) {
		const outcomes = new Set(deciding.map((verdict) => verdict.outcome));
		if (outcomes.size > 1) return inconclusive(true);
		const sources = sourcePrecedence.filter((source) =>
			deciding.some((verdict) => verdict.source === source)
		);
		return {
			outcome: deciding[0]!.outcome,
			source: sources[0]!,
			sources,
			score: smallestScore(deciding),
			conflict: false
		};
	}

	const aiSide = latest.filter(
		(verdict) =>
			!deterministic.has(verdict.source) && (verdict.source === 'ai' || verdict.source === 'lean')
	);
	const self = latest.filter((verdict) => verdict.source === 'self');
	const aiOutcomes = new Set(aiSide.filter(conclusive).map((verdict) => verdict.outcome));
	const selfOutcome = self.find(conclusive)?.outcome;
	if (aiOutcomes.size === 1 && selfOutcome !== undefined && aiOutcomes.has(selfOutcome)) {
		const contributing = [...aiSide.filter(conclusive), ...self.filter(conclusive)];
		return {
			outcome: selfOutcome,
			source: AI_AND_SELF,
			sources: aiAndSelfOrder.filter((source) =>
				contributing.some((verdict) => verdict.source === source)
			),
			score: smallestScore(contributing),
			conflict: false
		};
	}
	return inconclusive();
}

/** True for the one outcome that counts as a pass. Partial and inconclusive never do. */
export const isPass = (outcome: AttemptOutcome): boolean => outcome === 'correct';

export interface PartResult {
	outcome: VerdictOutcome;
	/** The points the part is worth, for mock exams. */
	points?: number;
	/** Credit between 0 and 1 for a partial outcome. */
	score?: number | null;
}

export interface PartsResolution {
	outcome: Exclude<AttemptOutcome, 'pending'>;
	/** Points awarded: a correct part earns all of its points, a partial one its score share. */
	points: number;
	maxPoints: number;
}

/**
 * Combines the separately resolved parts of one item. The item is correct only if every part
 * is, in every mode. Mock exams sum the points per part.
 *
 * - every part correct: `correct`
 * - no part earns credit and one is wrong: `incorrect`
 * - no part earns credit and none is wrong: `inconclusive`
 * - some credit, and the only parts short of correct are inconclusive: `inconclusive`
 * - otherwise: `partial`
 */
export function resolveParts(parts: readonly PartResult[]): PartsResolution {
	if (parts.length === 0) throw new RangeError('an item has at least one part');

	let correct = 0;
	let incorrect = 0;
	let partial = 0;
	let open = 0;
	let points = 0;
	let maxPoints = 0;
	for (const part of parts) {
		const worth = part.points ?? 0;
		maxPoints += worth;
		switch (part.outcome) {
			case 'correct':
				correct++;
				points += worth;
				break;
			case 'partial': {
				partial++;
				const share = typeof part.score === 'number' ? Math.min(1, Math.max(0, part.score)) : 0;
				points += worth * share;
				break;
			}
			case 'incorrect':
				incorrect++;
				break;
			case 'inconclusive':
				open++;
				break;
		}
	}

	const outcome = ((): PartsResolution['outcome'] => {
		if (correct === parts.length) return 'correct';
		if (correct + partial === 0) return incorrect > 0 ? 'incorrect' : 'inconclusive';
		if (incorrect === 0 && partial === 0 && open > 0) return 'inconclusive';
		return 'partial';
	})();
	return { outcome, points, maxPoints };
}
