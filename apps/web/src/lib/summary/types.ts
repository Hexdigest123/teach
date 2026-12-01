import type { BadgeKind, LearnerStatus, XpKind } from '@teach/core';

/** A skill whose status changed during the session, with the change from one shape to the next. */
export interface MovedSkill {
	skillId: string;
	name: string;
	from: LearnerStatus;
	to: LearnerStatus;
}

/** Skills that come back on one day. `days` is counted from the learner's today: 0 is today, 1 is tomorrow. */
export interface ReturnDay {
	/** `YYYY-MM-DD` in the learner's time zone. */
	date: string;
	days: number;
	count: number;
}

/** One line of what the XP of the session consisted of. */
export interface XpPart {
	kind: XpKind;
	xp: number;
	/** How many credits of this kind. */
	count: number;
}

export interface SummaryQuest {
	/** A daily quest id, or `weekly`. */
	id: string;
	xp: number;
	/** For the weekly quest: the goal days it asks for. */
	target?: number;
}

export interface SummaryBadge {
	kind: BadgeKind;
	tier: number;
}

/** Everything that belongs to the game layer. Absent with the game elements at off. */
export interface SummaryGame {
	xp: { earned: number; total: number; parts: XpPart[] };
	/** The daily goal was met by this session; `fresh` when this was the session that met it today. */
	goal: { fresh: boolean };
	streak: {
		days: number;
		/** This session started the day's count, so the number ticked up. */
		ticked: boolean;
		/** 7, 30 or 100 when this session reached it. */
		milestone: number | null;
	};
	quests: SummaryQuest[];
	badges: SummaryBadge[];
}

/** How a session of the lesson path ended. */
export type LessonOutcome = 'passed' | 'replayed' | 'test-out-passed' | 'test-out-failed';

/** The lesson of the lesson path a session belonged to: its node, or the unit of a test-out. */
export interface SummaryLesson {
	/** The skill's name; for a review or a test-out the unit's title. */
	nodeLabel: string;
	kind: 'intro' | 'practice' | 'check' | 'review' | 'test-out';
	outcome: LessonOutcome;
}

export type SessionSummary =
	| { state: 'open'; courseId: string; sessionId: string }
	| {
			state: 'done';
			course: { id: string; title: string };
			sessionId: string;
			/** The game elements setting; the page picks its motion from it. */
			mode: 'full' | 'calm' | 'off';
			/** Whether the person switched sounds on. */
			sound: boolean;
			minutes: number;
			taskCount: number;
			moved: MovedSkill[];
			returns: ReturnDay[];
			/** More work is due now: the "Keep going" action. */
			keepGoing: boolean;
			game: SummaryGame | null;
			/** The lesson of the path the session passed, replayed or tested out of; null for any other. */
			lesson: SummaryLesson | null;
			/**
			 * Where the main button leads: the course home (its path) after a session of the path, the
			 * practice hub after its session over the due skills.
			 */
			returnTo: 'course' | 'practice' | 'home';
	  };
