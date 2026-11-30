import { MAX_MISCONCEPTION_CANDIDATES, type MisconceptionCandidate } from '@teach/prompts';
import { z } from 'zod';

const candidateSchema = z.object({
	id: z.uuid(),
	label: z.string().trim().min(1).max(200),
	description: z.string().trim().max(500).nullish()
});

/**
 * The misconceptions an item offers the explainer: at most five, in the order the item lists
 * them. Until the catalogue of misconceptions exists (M4), an item carries them in its
 * `params.misconceptions`; an entry that is malformed is left out, and so is every one past
 * the fifth, so a bad item can never widen the choice.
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
