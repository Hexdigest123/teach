import { MIN_REPORT_ANSWERS, shareOf } from './sample';

/**
 * Validation probes of one kind of inference over a course: the diagnosis concluded something about
 * a skill without asking it (inferred known from a harder skill, or blocked behind a wrong
 * prerequisite) and asked it anyway, with an answer that changes nothing.
 */
export interface InferenceProbes {
	kind: string;
	asked: number;
	correct: number;
}

/** `weak`: the inference was right less often than `minAccuracy`. */
export type InferenceVerdict = 'sound' | 'weak' | 'insufficient';

export interface InferenceAccuracy {
	kind: string;
	asked: number;
	/** The share of probes on which the inference held; null below the minimum. */
	accuracy: number | null;
	verdict: InferenceVerdict;
}

export interface InferenceOptions {
	minAnswers: number;
	minAccuracy: number;
}

export const defaultInference: InferenceOptions = {
	minAnswers: MIN_REPORT_ANSWERS,
	minAccuracy: 0.8
};

/** Kinds that predict a wrong answer: the skill was concluded not to be known. */
const predictsWrong = new Set(['blocked', 'unknown', 'inferred_unknown']);

/**
 * Diagnosis validation: how often each kind of inference held when it was checked by a validation
 * probe. An inference of knowledge holds when the probe was answered correctly; a block (or any
 * conclusion that the skill is not known) holds when it was not.
 */
export function inferenceAccuracy(
	rows: readonly InferenceProbes[],
	options: InferenceOptions = defaultInference
): InferenceAccuracy[] {
	return rows
		.map((row): InferenceAccuracy => {
			const held = predictsWrong.has(row.kind) ? row.asked - row.correct : row.correct;
			const accuracy = shareOf({ answers: row.asked, hits: held }, options.minAnswers);
			return {
				kind: row.kind,
				asked: row.asked,
				accuracy,
				verdict:
					accuracy === null ? 'insufficient' : accuracy >= options.minAccuracy ? 'sound' : 'weak'
			};
		})
		.sort((a, b) => a.kind.localeCompare(b.kind));
}
