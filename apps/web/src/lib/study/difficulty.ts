/**
 * Difficulty of practice tasks (docs/03): chosen so that the learner succeeds on roughly 75 to 85
 * percent of attempts. Below that range the practice is too hard to pay off without immediate
 * feedback; far above it is too easy to help.
 *
 * Items carry no difficulty number of their own. The time the author expects the task to take
 * (`expectedSeconds`) is the measure here: a longer task is a harder one.
 */
export const TARGET_SUCCESS = { low: 0.75, high: 0.85 } as const;

/** How many of the last practice attempts on the skill the rate is read from. */
export const RECENT_WINDOW = 6;
/** Fewer attempts than this say nothing yet. */
export const MIN_RECENT = 3;

export type DifficultyChoice = 'auto' | 'easier' | 'harder';
/** -1 easier, 0 as before, 1 harder. */
export type Direction = -1 | 0 | 1;

export const difficultyChoices: readonly DifficultyChoice[] = ['auto', 'easier', 'harder'];

export const isDifficultyChoice = (value: unknown): value is DifficultyChoice =>
	value === 'auto' || value === 'easier' || value === 'harder';

/**
 * Which way the next task moves. The learner's own choice wins; otherwise the success rate of the
 * last attempts is compared with the target range.
 */
export function directionFor(
	recent: readonly boolean[],
	choice: DifficultyChoice = 'auto'
): Direction {
	if (choice === 'easier') return -1;
	if (choice === 'harder') return 1;
	const window = recent.slice(-RECENT_WINDOW);
	if (window.length < MIN_RECENT) return 0;
	const rate = window.filter(Boolean).length / window.length;
	if (rate > TARGET_SUCCESS.high) return 1;
	if (rate < TARGET_SUCCESS.low) return -1;
	return 0;
}

export type TaskKind = 'conceptual' | 'procedural';

/** Conceptual tasks are chosen from given options; procedural ones are worked out and written. */
export const kindOfAnswer = (answerType: string): TaskKind =>
	answerType === 'choice' || answerType === 'ordering' || answerType === 'gaps'
		? 'conceptual'
		: 'procedural';

export interface PracticeCandidate {
	itemId: string;
	expectedSeconds: number;
	answerType: string;
	/** The learner has attempted this variant before. */
	seen: boolean;
}

/**
 * The next practice task among the items of a skill. The candidates are ranked by their expected
 * time; the one nearest the wanted rank is taken, where the middle moves a quarter of the range
 * with the direction. Unseen variants come before seen ones, and the kind (conceptual or
 * procedural) alternates where both exist. Deterministic: ties go to the smaller id.
 */
export function pickPracticeItem(
	candidates: readonly PracticeCandidate[],
	options: { direction: Direction; lastKind?: TaskKind | null }
): string | null {
	if (candidates.length === 0) return null;
	const ranked = [...candidates].sort(
		(a, b) => a.expectedSeconds - b.expectedSeconds || a.itemId.localeCompare(b.itemId)
	);
	const last = ranked.length - 1;
	const wanted = Math.min(Math.max(last * (0.5 + 0.25 * options.direction), 0), last);
	const kinds = new Set(ranked.map((c) => kindOfAnswer(c.answerType)));
	let best: { id: string; score: number } | null = null;
	ranked.forEach((candidate, rank) => {
		let score = Math.abs(rank - wanted);
		if (candidate.seen) score += ranked.length + 1;
		if (
			kinds.size > 1 &&
			options.lastKind &&
			kindOfAnswer(candidate.answerType) === options.lastKind
		) {
			score += 0.75;
		}
		if (best === null || score < best.score) best = { id: candidate.itemId, score };
	});
	return (best as { id: string } | null)?.id ?? null;
}
