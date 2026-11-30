import type { ExpertiseLevel, LearnerStatus } from '../status';
import type { SerialCard } from '../schedule';

/** What the composer needs to know of one skill of the learner's course. */
export interface ComposerSkill {
	id: string;
	/** Share of old-exam points; 0 or more. */
	examWeight: number;
	/** Length of the longest chain of prerequisites below the skill. */
	depth: number;
	/** The effective status, including inference. */
	status: LearnerStatus;
	dueAt: number | null;
	card: SerialCard | null;
	/** Extra checks still owed after a correct answer with low confidence. */
	fragileOwed: number;
	expertise: ExpertiseLevel;
	/** At least one approved item exists to check or practise with. */
	available: boolean;
	/** Skills joined to this one by a `confusable` edge. */
	confusableWith: readonly string[];
	/** Minutes one check on this skill takes, from the learner's own median where known. */
	minutesPerTask?: number;
}

/**
 * Times the composer plans with. They are planning figures, not rules of the learning design,
 * which is why they are not in the policy: the number of tasks and their length in a session.
 */
export interface ComposerTimes {
	checkMinutes: number;
	practiceMinutes: number;
	/** Practice tasks after an introduction (one to three). */
	practiceTasks: number;
	introduceMinutes: Record<ExpertiseLevel, number>;
}

export const defaultTimes: ComposerTimes = {
	checkMinutes: 2,
	practiceMinutes: 2,
	practiceTasks: 2,
	introduceMinutes: { novice: 5, intermediate: 4, advanced: 2 }
};

export type TaskKind = 'check' | 'introduce' | 'practice';
export type TaskReason = 'confirmation' | 'due' | 'fragile' | 'new' | 'continue';

export interface PlanTask {
	kind: TaskKind;
	skillId: string;
	minutes: number;
	reason: TaskReason;
	/** The introduction format; set on `introduce` tasks. */
	expertise?: ExpertiseLevel;
	/** Checks show no topic name until the verdict. */
	hideTopic: boolean;
}

/** Stored in `study_session.plan`. */
export interface SessionPlan {
	schema_version: 1;
	tasks: PlanTask[];
	minutes: number;
	budgetMinutes: number;
	/** Skills due before this session, and how many of them the session did not reach. */
	due: { count: number; minutes: number; deferred: number };
	/** New skills the session starts and in-progress skills it continues. */
	introduced: string[];
	continued: string[];
	/** Introductions were held back because the due list does not fit within the share of the budget. */
	introductionsHeld: boolean;
}
