import { MAX_MISCONCEPTION_CANDIDATES, type MisconceptionCandidate } from '@teach/prompts';
import { z } from 'zod';

const candidateSchema = z.object({
	id: z.uuid(),
	label: z.string().trim().min(1).max(200),
	description: z.string().trim().max(500).nullish()
});

/**
 * The misconceptions of the skill's catalogue (the `misconception` table, not retired, oldest
 * first) as candidates: at most five, so that the choice is never wider than docs/03 allows.
 */
export function catalogueCandidates(
	rows: readonly { id: string; label: string; descriptionMd: string }[]
): MisconceptionCandidate[] {
	return rows.slice(0, MAX_MISCONCEPTION_CANDIDATES).map((row) => ({
		id: row.id,
		label: row.label.slice(0, 200),
		description: row.descriptionMd.trim() === '' ? null : row.descriptionMd.slice(0, 500)
	}));
}

/**
 * The candidates the explainer chooses from: the catalogue of the item's primary skill, which is
 * where the pipeline keeps misconceptions (generated items carry none of their own). An item of
 * a skill without a catalogue may still list its own in `params.misconceptions` (hand-written
 * items of M2).
 */
export function explanationCandidates(
	catalogue: readonly { id: string; label: string; descriptionMd: string }[],
	params: unknown
): MisconceptionCandidate[] {
	return catalogue.length > 0 ? catalogueCandidates(catalogue) : candidatesOf(params);
}

/**
 * The misconceptions an item lists in its `params.misconceptions`: at most five, in the order
 * the item lists them; an entry that is malformed is left out, and so is every one past the
 * fifth, so a bad item can never widen the choice.
 */
export function candidatesOf(params: unknown): MisconceptionCandidate[] {
	if (typeof params !== 'object' || params === null) return [];
	const listed: unknown = (params as Record<string, unknown>).misconceptions;
	if (!Array.isArray(listed)) return [];
	const found: MisconceptionCandidate[] = [];
	const seen = new Set<string>();
	for (const entry of listed as unknown[]) {
		const parsed = candidateSchema.safeParse(entry);
		if (!parsed.success || seen.has(parsed.data.id)) continue;
		seen.add(parsed.data.id);
		found.push({
			id: parsed.data.id,
			label: parsed.data.label,
			description: parsed.data.description ?? null
		});
		if (found.length === MAX_MISCONCEPTION_CANDIDATES) break;
	}
	return found;
}
