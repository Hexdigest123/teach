import type { AttemptMode, AttemptOutcome, OutcomeSource, TargetLevel } from '../learning';

/** The status of a skill for one learner. Never set directly: it is derived from the log. */
export const learnerStatuses = [
	'unseen',
	'provisional',
	'learning',
	'consolidating',
	'mastered'
] as const;
export type LearnerStatus = (typeof learnerStatuses)[number];

/** Which introduction format a skill gets. */
export const expertiseLevels = ['novice', 'intermediate', 'advanced'] as const;
export type ExpertiseLevel = (typeof expertiseLevels)[number];

/** Statuses that satisfy the prerequisite gate. `learning` does not: it is not reliable yet. */
export const prerequisiteStatuses: readonly LearnerStatus[] = [
	'provisional',
	'consolidating',
	'mastered'
];

/**
 * One row of the attempt log, as status derivation reads it: an attempt together with the facts
 * of its item that count. `skillId` is the primary skill of the item; secondary skills are logged
 * but do not count in version 1.
 */
export interface LogAttempt {
	id: string;
	skillId: string;
	/** The variant: attempts on the same item are the same variant. */
	itemId: string;
	mode: AttemptMode;
	outcome: AttemptOutcome;
	outcomeSource: OutcomeSource | null;
	confidence: number | null;
	hintRung: number;
	revealed: boolean;
	durationMs: number | null;
	submittedAt: Date;
	/** The learner's calendar day of `submittedAt`, `YYYY-MM-DD`. */
	localDay: string;
	/** The cognitive level of the item's template. */
	itemLevel: TargetLevel | null;
	/** The template's estimate of the time a task takes. */
	expectedSeconds: number | null;
	/** The tutor was asked before the answer was sent (practice). */
	tutored: boolean;
	/** The learner skipped the task; its verdict is incorrect. */
	skipped: boolean;
}

/**
 * What status derivation needs besides the log and the policy: the settings of the enrolment and
 * two facts of the skill. A function of these, the log and the policy and of nothing else.
 */
export interface SkillContext {
	/** `YYYY-MM-DD` or null. */
	examDate: string | null;
	/** Between the policy's bounds; null for the policy's default. */
	targetRetention: number | null;
	/** The skill has no deterministically checkable items: `ai+self` verdicts count. */
	selfAssessed: boolean;
	targetLevel: TargetLevel;
}

export const defaultSkillContext: SkillContext = {
	examDate: null,
	targetRetention: null,
	selfAssessed: false,
	targetLevel: 'apply'
};

/** Log order: by time, then by identifier, so that equal times still have one order. */
export const compareAttempts = (a: LogAttempt, b: LogAttempt): number => {
	const byTime = a.submittedAt.getTime() - b.submittedAt.getTime();
	if (byTime !== 0) return byTime;
	return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};
