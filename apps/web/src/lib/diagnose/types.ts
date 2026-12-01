import type { IntroStepKind } from '@teach/core';
import type { CurrentTask, AttemptState, DisplayView, VerdictView } from '#lib/study/types.ts';
import type { SafeHtml } from '#lib/safe-html.ts';

export interface DiagnoseCourse {
	id: string;
	title: string;
	locale: string;
}

/** One skill in the result view. */
export interface ResultSkill {
	id: string;
	name: string;
	/** Answered correctly without confidence. */
	fragile: boolean;
	/** Concluded from a harder skill, not asked. */
	inferred: boolean;
	/** Answered wrongly with confidence: a likely misconception. */
	misconception: boolean;
	/** The misconceptions the chosen options of such answers name, by their names. */
	misconceptionNames: string[];
	/** Answered wrongly too few times to count as not known for certain. */
	uncertain: boolean;
}

/** An answered probe, shown again with the reference solution when the diagnosis ends. */
export interface ReviewEntry {
	attemptId: string;
	position: number;
	/** The name of the skill, now that the diagnosis is over. */
	skill: string;
	promptHtml: SafeHtml;
	/** "I don't know". */
	skipped: boolean;
	/** What the learner entered. */
	display: DisplayView[] | null;
	/** Null while the check of the answer is still running. */
	outcome: VerdictView['outcome'] | null;
	referenceHtml: SafeHtml | null;
}

export type DiagnosePage =
	/** The course has no tasks that can serve as probes. */
	| { state: 'empty'; course: DiagnoseCourse }
	| {
			state: 'start';
			course: DiagnoseCourse;
			skills: number;
			/** The most probes the diagnosis will ask. */
			max: number;
			/** The person skipped it before. */
			skipped: boolean;
	  }
	| {
			state: 'probe';
			course: DiagnoseCourse;
			sessionId: string;
			/** Probes answered so far. */
			answered: number;
			max: number;
			current: CurrentTask;
	  }
	| {
			state: 'waiting';
			course: DiagnoseCourse;
			sessionId: string;
			answered: number;
			max: number;
			attemptId: string;
	  }
	| {
			/** Under `review_at_end`: the answered probes with their solutions, before the result. */
			state: 'review';
			course: DiagnoseCourse;
			entries: ReviewEntry[];
	  }
	| {
			state: 'result';
			course: DiagnoseCourse;
			probes: number;
			known: ResultSkill[];
			notKnown: ResultSkill[];
			untested: ResultSkill[];
			/** Provisional skills that have a check task: the confirmation check. */
			confirmable: number;
	  };

/** What the answer route of a probe returns: nothing about the verdict. */
export interface ProbeSaved {
	saved: true;
}

export interface ProbeBody {
	sessionId: string;
	itemId: string;
	confidence?: 1 | 2 | 3 | 4;
	/** "I don't know". */
	skipped?: boolean;
	answer?: unknown;
	durationMs?: number;
}

/** The step of an introduction in front of the learner. */
export interface IntroStepView {
	kind: IntroStepKind;
	/** Position among the steps, counted from 1. */
	position: number;
	task: CurrentTask;
	/** A worked example without steps: the task with its solution; nothing is answered. */
	solutionHtml: SafeHtml | null;
	/**
	 * The steps of a worked example that are shown: all of them for an example; for a faded or
	 * completion step the ones not hidden, and all of them once the answer has its verdict.
	 */
	workedSteps: IntroWorkedStep[];
	/** How many of the last steps are still hidden: the learner gives the result. */
	hiddenSteps: number;
	/** Self-explanation: the principles to choose from for each step of an example, or none. */
	principles: string[] | null;
	/** The attempt of this step, when it was answered. */
	attempt: AttemptState | null;
}

/** One shown step of a worked example. */
export interface IntroWorkedStep {
	html: SafeHtml;
	/** The principle that justifies the step; null while the learner is asked for it. */
	principle: string | null;
	/** The principle the learner chose, when asked. */
	chosen: string | null;
	/** The choice named the principle of the step; null when nothing was asked or chosen. */
	correct: boolean | null;
}

export interface IntroExplainBody {
	sessionId: string;
	/** The step of the worked example, counted from 0. */
	step: number;
	principle: string;
}

export type IntroducePage =
	| { state: 'choose'; course: DiagnoseCourse; skills: IntroSkill[] }
	| {
			state: 'empty';
			course: DiagnoseCourse;
			skill: { id: string; name: string };
	  }
	| {
			state: 'ready';
			course: DiagnoseCourse;
			skill: { id: string; name: string };
			level: 'novice' | 'intermediate' | 'advanced';
			steps: number;
			/** Prerequisites that are not known yet: starting is then "introduce anyway". */
			needs: string[];
			status: IntroSkill['status'];
	  }
	| {
			state: 'step';
			course: DiagnoseCourse;
			skill: { id: string; name: string };
			level: 'novice' | 'intermediate' | 'advanced';
			sessionId: string;
			total: number;
			step: IntroStepView;
	  }
	| {
			state: 'done';
			course: DiagnoseCourse;
			skill: { id: string; name: string };
			level: 'novice' | 'intermediate' | 'advanced';
	  };

export interface IntroSkill {
	id: string;
	name: string;
	status: 'unseen' | 'provisional' | 'learning' | 'consolidating' | 'mastered';
	/** The prerequisite gate: every skill it requires is at least provisional. */
	ready: boolean;
	/** Names of the prerequisites that are not met, for the "needs X first" link. */
	needs: string[];
	/** The skill has material for an introduction. */
	material: boolean;
	/**
	 * The lesson path lets the introduction start: its intro node is current, or done (a replay).
	 * The path decides which skill comes next; the prerequisite gate above only informs.
	 */
	open: boolean;
}

export interface IntroAnswerBody {
	sessionId: string;
	itemId: string;
	confidence?: 1 | 2 | 3 | 4;
	skipped?: boolean;
	answer?: unknown;
	durationMs?: number;
}
