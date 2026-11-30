/** The most passages one explanation cites. */
export const MAX_CITATIONS = 3;

export interface ModelCitation {
	passageId: string;
	sentence: string;
}

/**
 * What of the model's citations may be stored: only passages that were offered to it (an id it
 * made up is dropped), each passage once with its first sentence, at most three. A sentence that
 * is not in the explanation, word for word, is kept as the passage alone, so that the learner
 * still sees where to read.
 */
export function validCitations(
	cited: readonly ModelCitation[],
	explanationMd: string,
	offered: readonly string[]
): { passageId: string; sentence: string | null }[] {
	const known = new Set(offered);
	const seen = new Set<string>();
	const kept: { passageId: string; sentence: string | null }[] = [];
	for (const citation of cited) {
		if (!known.has(citation.passageId) || seen.has(citation.passageId)) continue;
		seen.add(citation.passageId);
		const sentence = citation.sentence.trim();
		kept.push({
			passageId: citation.passageId,
			sentence: sentence !== '' && explanationMd.includes(sentence) ? sentence : null
		});
		if (kept.length === MAX_CITATIONS) break;
	}
	return kept;
}
