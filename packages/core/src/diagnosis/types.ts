import type { PolicyParams } from '../policy';

/** The number of probes after which a diagnosis stops under policy version 1. */
export const MAX_PROBES = 25;

/**
 * What the diagnosis knows of one skill. Only `known` and `unknown` rest on an answer of the
 * learner; `inferred_known` and `blocked` are conclusions drawn from the graph, and the rest
 * means there is no evidence.
 *
 * - `open`: nothing known yet, may still be asked.
 * - `known`: the probe was answered correctly (`fragile` when the learner was not confident).
 * - `inferred_known`: a harder skill was answered correctly and confidently.
 * - `unknown`: the probe was answered wrongly, or with "I don't know".
 * - `blocked`: a skill it requires is unknown, so it is not asked and stays unseen.
 * - `void`: it was asked and the answer gave no verdict (undecided check): untested.
 * - `waiting`: it was asked and the check is not finished.
 */
export type SkillMark =
	| { kind: 'open' }
	| { kind: 'known'; fragile: boolean }
	| { kind: 'inferred_known'; from: string }
	| { kind: 'unknown'; confident: boolean; skipped: boolean }
	| { kind: 'blocked'; by: string }
	| { kind: 'void' }
	| { kind: 'waiting' };

/** One answered probe, in the order the learner answered. */
export interface ProbeAnswer {
	skillId: string;
	outcome: 'correct' | 'incorrect' | 'partial' | 'inconclusive' | 'pending';
	/** 1 to 4; null when the learner gave none (a skip). */
	confidence: number | null;
	/** "I don't know" or a skipped probe. */
	skipped: boolean;
}

export interface DiagnosisState {
	marks: ReadonlyMap<string, SkillMark>;
	/** The skills asked so far, in order. */
	asked: readonly string[];
}

export interface DiagnosisOptions {
	/** The confidence from which an answer counts as confident: `policy.mastery.high_confidence`. */
	highConfidence: number;
	maxProbes: number;
}

/** The values of policy version 1. */
export const defaultDiagnosisOptions: DiagnosisOptions = {
	highConfidence: 3,
	maxProbes: MAX_PROBES
};

/** The options of a diagnosis under a policy: its `diagnosis` section and the confidence rule. */
export function diagnosisOptionsOf(
	policy: Pick<PolicyParams, 'mastery' | 'diagnosis'>
): DiagnosisOptions {
	return {
		highConfidence: policy.mastery.high_confidence,
		maxProbes: policy.diagnosis.max_probes
	};
}

export type StopReason = 'settled' | 'limit';

/** The three groups of the result, and why a skill is where it is. */
export interface DiagnosisSummary {
	/** Probed correctly or inferred from a harder skill: provisional. */
	known: string[];
	/** Of `known`: answered correctly without confidence. */
	fragile: string[];
	/** Of `known`: concluded from a harder skill, not asked. */
	inferred: string[];
	/** Asked and not known. */
	notKnown: string[];
	/** Of `notKnown`: wrong with confidence, a likely misconception. */
	misconceptions: string[];
	/** No evidence: not asked, behind an unknown skill, or without a verdict. */
	untested: string[];
}
