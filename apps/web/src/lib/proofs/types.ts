import type { SafeHtml } from '#lib/safe-html.ts';

export type ProofOutcome = 'correct' | 'partial' | 'incorrect' | 'inconclusive';

/** One line of the rubric, as the learner sees it after answering. */
export interface RubricLine {
	id: string;
	text: string;
	points: number;
}

/** What is known of one criterion once the attempt is resolved. */
export interface CriterionResultView extends RubricLine {
	/** The learner ticked it. */
	self: boolean;
	/** How many of the assessments awarded it, with a quote that code found in the answer. */
	awardedBy: number;
	/** A quote from the learner's text that one of the assessments gave for it, as found by code. */
	quote: string | null;
}

/** The proof the learner wrote and the rubric it is judged by. */
interface ProofBase {
	attemptId: string;
	answer: string;
	referenceHtml: SafeHtml | null;
	criteria: RubricLine[];
}

/**
 * Where a free-text proof stands. The learner ticks the criteria after the reference solution is
 * shown and before the AI assessment is: `self` comes first, and the assessment is not in the
 * state until the learner's own is recorded.
 */
export type ProofState =
	| ({ status: 'self' } & ProofBase)
	| ({ status: 'waiting' } & ProofBase)
	| ({
			status: 'resolved';
			outcome: ProofOutcome;
			/** `ai+self` when the two agreed; null when nothing decided. */
			source: 'ai+self' | null;
			aiOutcome: ProofOutcome | null;
			selfOutcome: ProofOutcome | null;
			/** Why the AI verdict is what it is: `agreed`, `disagreed`, `assessor_failed`, `too_short`. */
			aiReason: string | null;
			assessments: number;
			results: CriterionResultView[];
			explanation: null;
	  } & ProofBase);

export interface ProofTaskView {
	id: string;
	promptHtml: SafeHtml;
}

export interface ProofPage {
	course: { id: string; title: string; locale: string };
	task: ProofTaskView;
	/** The attempt the page was opened on, or null for a fresh proof. */
	state: ProofState | null;
}

export interface ProofIndexPage {
	course: { id: string; title: string; locale: string };
	tasks: { id: string; promptHtml: SafeHtml; lastOutcome: ProofOutcome | null }[];
}
