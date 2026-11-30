import type { ClientItem } from '@teach/core';
import type { SafeHtml } from '#lib/safe-html.ts';

export type DisplayView =
	| { kind: 'math'; html: SafeHtml; note?: string }
	| { kind: 'text'; text: string }
	| { kind: 'code'; text: string };

/** What the browser is told of a verdict, once one exists. The key of the item is not in it. */
export interface VerdictView {
	attemptId: string;
	outcome: 'correct' | 'incorrect' | 'partial' | 'inconclusive';
	/** Where the verdict comes from: the checker library, an exact key, the tests of code. */
	source: 'cas' | 'key' | 'tests' | null;
	/** A reason the interface has a sentence for. */
	reason: string | null;
	/** The line of a derivation that is the first wrong one, counted from 1. */
	firstErrorStep: number | null;
	skipped: boolean;
	/** The cases of a code check that passed and failed, without their inputs or outputs. */
	cases: boolean[] | null;
	confidence: number | null;
	/** What the person entered, to show it again beside the verdict. */
	display: DisplayView[] | null;
	referenceHtml: SafeHtml | null;
	/** The explanation arrives from its own job: absent, expected, or here. */
	explanation: { state: 'pending' } | { state: 'ready'; html: SafeHtml } | null;
}

export type AttemptState =
	{ status: 'pending'; attemptId: string } | { status: 'resolved'; verdict: VerdictView };

export type GapPart =
	{ kind: 'text'; text: string } | { kind: 'gap'; id: string; options?: string[] };

export interface CurrentTask {
	item: ClientItem;
	/** The task text, rendered on the server. Absent for gaps, whose text is in `gapParts`. */
	promptHtml: SafeHtml | null;
	gapParts: GapPart[] | null;
	/** The options of a choice and the pieces of an ordering with their formulas rendered, by id. */
	richText: Record<string, SafeHtml>;
	/** Where the task is in the session, counted from 1. */
	position: number;
	attempt: AttemptState | null;
}

export type StudyPage =
	| { state: 'start'; course: { id: string; title: string }; taskCount: number }
	| {
			state: 'session';
			course: { id: string; title: string; locale: string };
			sessionId: string;
			total: number;
			/** Tasks with an attempt, the pending one included. */
			answered: number;
			/** The outcome of each task answered so far, in order, for the progress bar. */
			progress: ('correct' | 'incorrect' | 'partial' | 'inconclusive' | 'pending')[];
			current: CurrentTask | null;
			finished: boolean;
	  };

/** What the answer route returns. */
export type SubmitResult = AttemptState;

/** The body of the answer route. `answer` is in the shape the checker of the item reads. */
export interface AnswerBody {
	sessionId: string;
	itemId: string;
	confidence: 1 | 2 | 3 | 4;
	skipped?: boolean;
	/** The plain value of the answer input; the server decides what it means for the checker. */
	answer?: unknown;
	durationMs?: number;
}
