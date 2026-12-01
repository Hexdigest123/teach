import type { RequiresEdge } from '../status';
import type { PrerequisiteObservation } from './replay';
import { MIN_REPORT_ANSWERS, pointsBetween, shareOf, type Tally } from './sample';

/** `no_value`: the dependant fails about as often whether or not the prerequisite is known. */
export type EdgeVerdict = 'predictive' | 'no_value' | 'insufficient';

export interface EdgeValidity {
	from: string;
	to: string;
	/** Checks on the dependant while the prerequisite was known, and the share failed. */
	knownAnswers: number;
	knownFailure: number | null;
	unknownAnswers: number;
	unknownFailure: number | null;
	/** Failure when not known minus failure when known, in points. */
	difference: number | null;
	verdict: EdgeVerdict;
}

export interface EdgeOptions {
	minAnswers: number;
	/** Points by which not knowing the prerequisite must raise failure for the edge to predict. */
	threshold: number;
}

export const defaultEdges: EdgeOptions = { minAnswers: MIN_REPORT_ANSWERS, threshold: 10 };

/**
 * Prerequisite edges: for every `requires` edge, how often a counted check on the dependant
 * failed while the prerequisite was known, against while it was not. An edge whose prerequisite
 * does not raise failure by `threshold` points, with enough answers on both sides, has no
 * predictive value and is a candidate to remove. Edges without value come first.
 */
export function edgeValidity(
	edges: readonly RequiresEdge[],
	observations: readonly PrerequisiteObservation[],
	options: EdgeOptions = defaultEdges
): EdgeValidity[] {
	const key = (from: string, to: string) => `${from}>${to}`;
	const tallies = new Map<string, { known: Tally; unknown: Tally }>();
	for (const edge of edges) {
		tallies.set(key(edge.from, edge.to), {
			known: { answers: 0, hits: 0 },
			unknown: { answers: 0, hits: 0 }
		});
	}
	for (const o of observations) {
		const entry = tallies.get(key(o.from, o.to));
		if (!entry) continue;
		const side = o.prerequisiteKnown ? entry.known : entry.unknown;
		side.answers += 1;
		if (o.failed) side.hits += 1;
	}
	const rows = edges.map((edge): EdgeValidity => {
		const { known, unknown } = tallies.get(key(edge.from, edge.to))!;
		const knownFailure = shareOf(known, options.minAnswers);
		const unknownFailure = shareOf(unknown, options.minAnswers);
		const difference =
			knownFailure !== null && unknownFailure !== null
				? pointsBetween(unknownFailure, knownFailure)
				: null;
		return {
			from: edge.from,
			to: edge.to,
			knownAnswers: known.answers,
			knownFailure,
			unknownAnswers: unknown.answers,
			unknownFailure,
			difference,
			verdict:
				difference === null
					? 'insufficient'
					: difference >= options.threshold
						? 'predictive'
						: 'no_value'
		};
	});
	const rank = { no_value: 0, predictive: 1, insufficient: 2 } as const;
	return rows.sort(
		(a, b) =>
			rank[a.verdict] - rank[b.verdict] ||
			(a.difference ?? 0) - (b.difference ?? 0) ||
			key(a.from, a.to).localeCompare(key(b.from, b.to))
	);
}
