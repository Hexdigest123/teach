import type { ClientItem } from '@teach/core';
import type { SafeHtml } from '#lib/safe-html.ts';
import type { GameMode } from '@teach/core';
import type { DifficultyChoice } from './difficulty.ts';
import type { HintRung, RungKind } from './hints.ts';

export type DisplayView =
	| { kind: 'math'; html: SafeHtml; note?: string }
	| { kind: 'text'; text: string }
	| { kind: 'code'; text: string };

/** What the browser is told of a verdict, once one exists. The key of the item is not in it. */
/** The statuses of a step of a proof that Lean checked, as the checker names them. */
export const stepStatuses = [
	'verified',
	'false',
	'proved_unjustified',
	'gap',
	'not_checkable'
] as const;
export type StepStatus = (typeof stepStatuses)[number];

/** What Lean said about one step of a learner's proof: the sentence they wrote and its status. */
export interface StepFeedback {
	/** From 1. */
	index: number;
	quote: string;
	status: StepStatus;
}

export interface VerdictView {
	attemptId: string;
	outcome: 'correct' | 'incorrect' | 'partial' | 'inconclusive';
	/** Where the verdict comes from: the checker library, an exact key, the tests of code. */
	source: 'cas' | 'key' | 'tests' | null;
	/** A reason the interface has a sentence for. */
	reason: string | null;
	/** The line of a derivation that is the first wrong one, counted from 1. */
	firstErrorStep: number | null;
	/** Who found that line: the checker, or a model (then the panel labels it as found by AI). */
	firstErrorStepBy?: 'checker' | 'ai';
	skipped: boolean;
	/** The cases of a code check that passed and failed, without their inputs or outputs. */
	cases: boolean[] | null;
	confidence: number | null;
	/** A proof that Lean checked: the verdict on each step. Absent for every other verdict. */
	steps?: StepFeedback[] | null;
	/** What the person entered, to show it again beside the verdict. */
	display: DisplayView[] | null;
	referenceHtml: SafeHtml | null;
	/** The XP the verdict earned, as the game layer has counted it. */
	xp: number;
	/** Check mode: what happens to the skill now. Absent in practice and for an undecided verdict. */
	next?: NextView | null;
	/** The explanation arrives from its own job: absent, expected, or here. */
	explanation:
		| { state: 'pending' }
		| {
				state: 'ready';
				html: SafeHtml;
				citations: CitationView[];
				/** The misconception the explainer matched, a model's choice; null for "no match". */
				misconception?: string | null;
		  }
		| null;
}

/** After a check: practice on the skill follows, it returns in so many days, or in a later session. */
export type NextView =
	| { kind: 'relearn' }
	| { kind: 'relearn_if_wrong' }
	| { kind: 'returns'; days: number }
	| { kind: 'later' };

/** A passage of the course material an explanation rests on, and the sentence that rests on it. */
export interface CitationView {
	passageId: string;
	sentence: string | null;
}

/** What the passage viewer shows: the passage as text of the lecturer, and where it is from. */
export interface PassageView {
	id: string;
	documentId: string;
	filename: string;
	pageFrom: number;
	pageTo: number;
	html: SafeHtml;
}

export type AttemptState =
	| { status: 'pending'; attemptId: string; next?: NextView | null }
	| { status: 'resolved'; verdict: VerdictView };

export type GapPart =
	{ kind: 'text'; text: string } | { kind: 'gap'; id: string; options?: string[] };

/** What a hint gave: its text for an authored rung and for the solution, else the tutor writes it on request. */
export interface GivenHint {
	rung: HintRung;
	kind: RungKind;
	html: SafeHtml | null;
}

/** The hint ladder of one practice task: the rungs used so far and what the next one is. */
export interface HintState {
	used: number;
	next: HintRung | null;
	given: GivenHint[];
}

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
	/** Practice only: the hint ladder. Absent in check mode, which has no help. */
	hints: HintState | null;
}

export interface StartSkill {
	id: string;
	name: string;
	status: string;
	/** The skill has tasks to practise with. */
	practicable: boolean;
}

export type StudyMode = 'check' | 'practice';

export type StudyPage =
	| {
			state: 'start';
			course: { id: string; title: string };
			taskCount: number;
			/** How many proofs the course has: they are answered on the screen of the proofs. */
			proofs: number;
			skills: StartSkill[];
			/** The exam date is near, or none is known: whether exam mode is offered, and why first. */
			exam: { available: boolean; near: boolean };
			/** A link from a skill page: practise this skill, or introduce it anyway. */
			intent: {
				mode: 'practice' | 'introduce';
				skill: { id: string; name: string; practicable: boolean };
			} | null;
	  }
	| {
			state: 'mode';
			/** A mode with a screen of its own (introduction, diagnosis, mock): the session is open, its screen is plugged in. */
			mode: 'introduce' | 'diagnose' | 'mock';
			course: { id: string; title: string; locale: string };
			sessionId: string;
			skill: { id: string; name: string } | null;
			expertise: 'novice' | 'intermediate' | 'advanced' | null;
	  }
	| {
			state: 'session';
			mode: StudyMode;
			course: { id: string; title: string; locale: string };
			sessionId: string;
			total: number;
			/** Tasks with an attempt, the pending one included. */
			answered: number;
			/** The outcome of each task answered so far, in order, for the progress bar. */
			progress: ('correct' | 'incorrect' | 'partial' | 'inconclusive' | 'pending')[];
			current: CurrentTask | null;
			finished: boolean;
			/** The game elements setting and the XP the session has earned, for the counter in the band. */
			game: { mode: GameMode; xp: number };
			/** The session that follows in a composed day, when this one is done. */
			next: string | null;
			/** Practice: the skill and the difficulty chosen. */
			practice: { skillName: string | null; difficulty: DifficultyChoice } | null;
			/** A round of a lesson of the lesson path: from round 2 on, the tasks still wrong come back. */
			lesson?: { kind: 'intro' | 'practice' | 'check' | 'review'; round: number } | null;
			/** A test-out: the mistakes so far and how many it allows before it ends. */
			testOut?: { mistakes: number; allowed: number } | null;
	  };

/** What the answer route returns. */
export type SubmitResult = AttemptState;

/** The body of the answer route. `answer` is in the shape the checker of the item reads. */
export interface AnswerBody {
	sessionId: string;
	itemId: string;
	/** Required in check mode; practice does not ask for it. */
	confidence?: 1 | 2 | 3 | 4;
	skipped?: boolean;
	/** The plain value of the answer input; the server decides what it means for the checker. */
	answer?: unknown;
	durationMs?: number;
}
