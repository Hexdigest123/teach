import type { AttemptMode, AttemptOutcome } from '../learning';
import type { LocalDay } from './day';

/** An answer, as the game layer reads it: resolved, with the primary skill of its item. */
export interface GameAttempt {
	id: string;
	courseId: string;
	/** The primary skill of the item. */
	skillId: string | null;
	itemId: string;
	mode: AttemptMode;
	outcome: AttemptOutcome;
	confidence: number | null;
	/** The learner skipped the task (its verdict is incorrect); a skip earns nothing. */
	skipped: boolean;
	submittedAt: Date;
	policyVersion: number;
}

/** A session that was finished: every task of its plan answered or skipped. */
export interface GameSession {
	id: string;
	courseId: string;
	finishedAt: Date;
	policyVersion: number;
}

export const milestoneKinds = ['introduction', 'diagnosis', 'mock', 'chest'] as const;
export type MilestoneKind = (typeof milestoneKinds)[number];

/**
 * Something finished that earns a fixed amount once. `key` names what it is for: the skill of an
 * introduction, the course of a diagnosis, the sitting of a mock, the node of a chest opened on
 * the lesson path.
 */
export interface GameMilestone {
	kind: MilestoneKind;
	courseId: string;
	key: string;
	at: Date;
	policyVersion: number;
}

/** A skill that became mastered, or lost that status again. Comes from the status derivation. */
export interface GameStatusChange {
	courseId: string;
	skillId: string;
	status: 'mastered' | 'lapsed';
	at: Date;
}

export interface GameLog {
	attempts: GameAttempt[];
	sessions: GameSession[];
	milestones: GameMilestone[];
	statusChanges: GameStatusChange[];
}

/**
 * What the schedule and the skill graph say about each day. Both are functions of the log, so the
 * caller derives them; the game layer only asks the two questions.
 */
export interface DayFacts {
	/** Days on which at least one check was due. Any other day is a rest day. */
	due: ReadonlySet<LocalDay>;
	/** Days on which a new skill could be introduced. */
	introducible: ReadonlySet<LocalDay>;
}

export const xpKinds = [
	'task',
	'correct',
	'gap',
	'confidence',
	'practice',
	'introduction',
	'diagnosis',
	'mock',
	'quest',
	'chest'
] as const;
export type XpKind = (typeof xpKinds)[number];

/** One credit of XP. Never negative, never removed. `sourceKey` makes writing it twice harmless. */
export interface XpEvent {
	kind: XpKind;
	xp: number;
	courseId: string | null;
	attemptId: string | null;
	localDay: LocalDay;
	sourceKey: string;
	policyVersion: number;
}

export interface GameStateRow {
	xpTotal: number;
	xpWeek: number;
	weekStart: LocalDay | null;
	streakDays: number;
	streakBest: number;
	freezesHeld: number;
	lastGoalDay: LocalDay | null;
	policyVersion: number;
}

export interface BadgeEvidence {
	schema_version: 1;
	attempt_ids?: string[];
	session_ids?: string[];
	skill_ids?: string[];
	value?: number;
}

export const badgeKinds = [
	'first_session',
	'steady',
	'starting_point',
	'mastered',
	'long_way_back',
	'mistake_fixed',
	'fresh_eyes',
	'well_calibrated',
	'dress_rehearsal'
] as const;
export type BadgeKind = (typeof badgeKinds)[number];

export interface BadgeAward {
	badge: BadgeKind;
	tier: number;
	courseId: string | null;
	awardedAt: Date;
	evidence: BadgeEvidence;
}
