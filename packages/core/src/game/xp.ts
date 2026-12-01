import type { AttemptOutcome } from '../learning';
import { localDay, weekStart, type LocalDay } from './day';
import type { GameRules } from './rules';
import type { GameAttempt, GameMilestone, GameStateRow, XpEvent, XpKind } from './types';

/**
 * What came before an attempt, in submission order, among the resolved attempts of the same
 * person. Every rule below is a function of the attempt and this, so a rebuild from the whole log
 * and an update at the moment of one attempt give the same XP.
 */
export interface AttemptContext {
	/** The previous attempt on the same skill, any mode. */
	previous: { at: Date; outcome: AttemptOutcome } | null;
	/** Any earlier attempt on the same item, any mode. */
	itemSeen: boolean;
	/** An earlier check attempt on the same item. */
	checkItemSeen: boolean;
	/** Earlier XP-bearing check tasks on the same skill and day. */
	skillDayChecks: number;
	/** Earlier practice tasks on the same day. */
	dayPractice: number;
}

export const EMPTY_CONTEXT: AttemptContext = {
	previous: null,
	itemSeen: false,
	checkItemSeen: false,
	skillDayChecks: 0,
	dayPractice: 0
};

export interface XpPart {
	kind: XpKind;
	xp: number;
}

const DAY_MS = 86_400_000;

/** The previous attempt on the skill was at least `check_return_gap_days` earlier. */
export function isReturnAfterGap(
	attempt: Pick<GameAttempt, 'submittedAt'>,
	context: AttemptContext,
	rules: GameRules
): boolean {
	return (
		context.previous !== null &&
		attempt.submittedAt.getTime() - context.previous.at.getTime() >=
			rules.check_return_gap_days * DAY_MS
	);
}

/** Does the stated confidence match the outcome of a decided answer. */
export function isCalibrated(
	attempt: Pick<GameAttempt, 'confidence' | 'outcome'>,
	rules: Pick<GameRules, 'high_confidence'>
): boolean {
	if (attempt.confidence === null) return false;
	if (attempt.outcome === 'correct') return attempt.confidence >= rules.high_confidence;
	if (attempt.outcome === 'incorrect') return attempt.confidence < rules.high_confidence;
	return false;
}

/**
 * The XP of one resolved attempt. A wrong answer still earns the base XP; nothing here is ever
 * negative. A skipped task is an attempt with an incorrect verdict and earns nothing, in check
 * and in practice. Pending attempts earn nothing yet.
 */
export function attemptXp(
	attempt: GameAttempt,
	context: AttemptContext,
	rules: GameRules
): XpPart[] {
	if (attempt.outcome === 'pending' || attempt.skipped) return [];
	if (attempt.mode === 'practice') {
		const left = Math.max(
			0,
			rules.practice_daily_cap_xp - rules.practice_task_xp * context.dayPractice
		);
		const xp = Math.min(rules.practice_task_xp, left);
		return xp > 0 ? [{ kind: 'practice', xp }] : [];
	}
	if (attempt.mode !== 'check') return [];
	if (context.checkItemSeen) return [];
	if (context.skillDayChecks >= rules.check_tasks_per_skill_per_day) return [];
	const parts: XpPart[] = [{ kind: 'task', xp: rules.check_task_xp }];
	if (attempt.outcome === 'correct') {
		parts.push({ kind: 'correct', xp: rules.check_correct_xp });
		if (isReturnAfterGap(attempt, context, rules)) {
			parts.push({ kind: 'gap', xp: rules.check_return_after_gap_xp });
		}
	}
	if (isCalibrated(attempt, rules))
		parts.push({ kind: 'confidence', xp: rules.check_calibrated_xp });
	return parts.filter((part) => part.xp > 0);
}

/** The context of an attempt after it was counted, for the next one. Used by the rebuild fold. */
export interface ContextTracker {
	itemSeen: Set<string>;
	checkItemSeen: Set<string>;
	skillLast: Map<string, { at: Date; outcome: AttemptOutcome }>;
	skillDayChecks: Map<string, number>;
	dayPractice: Map<LocalDay, number>;
}

export function newTracker(): ContextTracker {
	return {
		itemSeen: new Set(),
		checkItemSeen: new Set(),
		skillLast: new Map(),
		skillDayChecks: new Map(),
		dayPractice: new Map()
	};
}

const skillKey = (attempt: GameAttempt) => attempt.skillId ?? `item:${attempt.itemId}`;

/** The context of the next attempt, read from the tracker. */
export function contextOf(
	tracker: ContextTracker,
	attempt: GameAttempt,
	day: LocalDay
): AttemptContext {
	return {
		previous: tracker.skillLast.get(skillKey(attempt)) ?? null,
		itemSeen: tracker.itemSeen.has(attempt.itemId),
		checkItemSeen: tracker.checkItemSeen.has(attempt.itemId),
		skillDayChecks: tracker.skillDayChecks.get(`${skillKey(attempt)}|${day}`) ?? 0,
		dayPractice: tracker.dayPractice.get(day) ?? 0
	};
}

export function track(
	tracker: ContextTracker,
	attempt: GameAttempt,
	context: AttemptContext,
	day: LocalDay
): void {
	tracker.itemSeen.add(attempt.itemId);
	if (attempt.mode === 'check' && !context.checkItemSeen) {
		// The item was seen, skipped or not; a skip earned nothing and uses no daily place.
		tracker.checkItemSeen.add(attempt.itemId);
		if (!attempt.skipped) {
			const key = `${skillKey(attempt)}|${day}`;
			tracker.skillDayChecks.set(key, (tracker.skillDayChecks.get(key) ?? 0) + 1);
		}
	}
	if (attempt.mode === 'practice' && !attempt.skipped) {
		tracker.dayPractice.set(day, (tracker.dayPractice.get(day) ?? 0) + 1);
	}
	tracker.skillLast.set(skillKey(attempt), {
		at: attempt.submittedAt,
		outcome: attempt.outcome
	});
}

/** Resolved attempts in the order every rule reads them. */
export function byAttemptOrder<T extends { submittedAt: Date; id: string }>(a: T, b: T): number {
	return (
		a.submittedAt.getTime() - b.submittedAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
	);
}

export function attemptEvents(
	attempt: GameAttempt,
	context: AttemptContext,
	rules: GameRules,
	timeZone: string
): XpEvent[] {
	const day = localDay(attempt.submittedAt, timeZone);
	return attemptXp(attempt, context, rules).map((part) => ({
		kind: part.kind,
		xp: part.xp,
		courseId: attempt.courseId,
		attemptId: attempt.id,
		localDay: day,
		sourceKey: `attempt:${attempt.id}`,
		policyVersion: attempt.policyVersion
	}));
}

const MILESTONE_XP = {
	introduction: 'introduction_xp',
	diagnosis: 'diagnosis_xp',
	mock: 'mock_sitting_xp',
	chest: 'chest_xp'
} as const;

/** The fixed XP of a milestone. Whether it is the first of its kind is for the caller to decide. */
export function milestoneEvent(
	milestone: GameMilestone,
	rules: GameRules,
	timeZone: string
): XpEvent | null {
	const xp = rules[MILESTONE_XP[milestone.kind]];
	if (xp <= 0) return null;
	return {
		kind: milestone.kind,
		xp,
		courseId: milestone.courseId,
		attemptId: null,
		localDay: localDay(milestone.at, timeZone),
		sourceKey: `${milestone.kind}:${milestone.key}`,
		policyVersion: milestone.policyVersion
	};
}

export const emptyGameState = (policyVersion: number): GameStateRow => ({
	xpTotal: 0,
	xpWeek: 0,
	weekStart: null,
	streakDays: 0,
	streakBest: 0,
	freezesHeld: 0,
	lastGoalDay: null,
	policyVersion
});

/**
 * Adds events to the XP part of the state. The week is the Monday-based week of the latest event;
 * XP of earlier weeks counts only toward the total. Adding events in any order gives one result.
 */
export function addEventsToState(state: GameStateRow, events: readonly XpEvent[]): GameStateRow {
	let { xpTotal, xpWeek, weekStart: week } = state;
	for (const event of events) {
		if (event.xp < 0) throw new RangeError('an XP event is never negative');
		xpTotal += event.xp;
		const eventWeek = weekStart(event.localDay);
		if (week === null || eventWeek > week) {
			week = eventWeek;
			xpWeek = event.xp;
		} else if (eventWeek === week) {
			xpWeek += event.xp;
		}
	}
	return { ...state, xpTotal, xpWeek, weekStart: week };
}
