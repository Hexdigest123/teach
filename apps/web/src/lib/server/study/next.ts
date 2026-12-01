import type { NextView } from '#lib/study/types.ts';

const DAY_MS = 86_400_000;
const utcDay = (ms: number) => Math.floor(ms / DAY_MS);

/**
 * What happens to the skill after a decided check (docs/03, Feedback, "Next"), from the state
 * the verdict left: relearning follows a failed check of a composed day when the policy asks for
 * it; otherwise the skill returns when the schedule says, in whole UTC days as the schedule
 * counts them. A skill without a date (a failed confirmation) returns in a later session. A check
 * still pending in such a day says that relearning follows if it turns out wrong: relearning is
 * planned for it and dropped when the verdict comes back without a failure.
 */
export function nextOf(input: {
	outcome: string;
	relearning: boolean;
	dueAt: number | null;
	now: number;
}): NextView | null {
	if (input.outcome === 'pending') return input.relearning ? { kind: 'relearn_if_wrong' } : null;
	if (input.outcome === 'inconclusive') return null;
	const failed = input.outcome === 'incorrect' || input.outcome === 'partial';
	if (failed && input.relearning) return { kind: 'relearn' };
	if (input.dueAt === null) return { kind: 'later' };
	return { kind: 'returns', days: Math.max(0, utcDay(input.dueAt) - utcDay(input.now)) };
}
