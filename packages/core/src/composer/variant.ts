import { seededRandom, shuffled } from '../random';

export interface VariantCandidate {
	itemId: string;
	/** When the learner last saw this variant, in milliseconds; null if never. */
	lastSeenAt: number | null;
}

/**
 * The variant for a review: one the learner has not seen, or else the one seen longest ago.
 * Among equals the seed decides, so the choice can be replayed. Null when there is none.
 */
export function chooseVariant(
	candidates: readonly VariantCandidate[],
	seed: number
): string | null {
	if (candidates.length === 0) return null;
	const mixed = shuffled(seededRandom(seed), candidates);
	let best = mixed[0]!;
	for (const candidate of mixed) {
		const a = candidate.lastSeenAt ?? -Infinity;
		const b = best.lastSeenAt ?? -Infinity;
		if (a < b) best = candidate;
	}
	return best.itemId;
}
