import type { PolicyParams } from '../policy';
import type { OutcomeSource } from '../learning';
import { countsAsProbe } from '../status/fold';
import type { LogAttempt } from '../status/types';
import type { ProbeAnswer } from './types';

/** The fields of a stored diagnosis attempt that decide how the diagnosis reads it. */
export interface ProbeAttempt {
	outcome: ProbeAnswer['outcome'];
	outcomeSource: OutcomeSource | null;
	confidence: number | null;
	skipped: boolean;
}

/**
 * The answer to a probe as the diagnosis engine reads it. The engine must conclude only what the
 * status fold concludes: under `status.rules` 2 a decided verdict that `countsAsProbe` refuses (an
 * AI verdict, or `ai+self` on a skill with a deterministic checker) is `inconclusive`, so it neither
 * marks the skill known or unknown nor infers anything. "I don't know" and a skip stay what they
 * are: the learner's own statement, not a verdict. Rules 1 reads every verdict, as before.
 */
export function probeAnswerOf(
	attempt: ProbeAttempt,
	skillId: string,
	policy: Pick<PolicyParams, 'resolution' | 'status'>,
	selfAssessed: boolean
): ProbeAnswer {
	const { skipped } = attempt;
	const decided =
		attempt.outcome === 'correct' ||
		attempt.outcome === 'incorrect' ||
		attempt.outcome === 'partial';
	let outcome = attempt.outcome;
	if (decided && !skipped && policy.status.rules !== 1) {
		const log = {
			mode: 'diagnose',
			outcome: attempt.outcome,
			outcomeSource: attempt.outcomeSource
		} as LogAttempt;
		if (!countsAsProbe(log, policy, { selfAssessed })) outcome = 'inconclusive';
	}
	return { skillId, outcome, confidence: skipped ? null : attempt.confidence, skipped };
}
