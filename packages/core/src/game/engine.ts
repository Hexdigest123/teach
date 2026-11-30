import { localDay, weekStart, type LocalDay } from './day';
import { evaluateBadges } from './badges';
import {
	completedQuests,
	reachableQuests,
	selectDailyQuests,
	type DailyQuestId,
	type DayActivity,
	type SkillLast
} from './quests';
import type { GameRules } from './rules';
import { applyGoalDay, EMPTY_STREAK, type StreakState } from './streak';
import type { BadgeAward, DayFacts, GameAttempt, GameLog, GameStateRow, XpEvent } from './types';
import {
	addEventsToState,
	attemptEvents,
	byAttemptOrder,
	contextOf,
	emptyGameState,
	milestoneEvent,
	newTracker,
	track,
	type AttemptContext
} from './xp';

export interface GameInput {
	userId: string;
	timeZone: string;
	log: GameLog;
	facts: DayFacts;
	/** The rules of a policy version. Each entry is counted under the policy of its own attempt. */
	rulesFor: (policyVersion: number) => GameRules;
	/** The policy that streak and quests are read under. */
	policyVersion: number;
}

export interface DayQuests {
	day: LocalDay;
	chosen: DailyQuestId[];
	completed: DailyQuestId[];
}

export interface GameResult {
	events: XpEvent[];
	state: GameStateRow;
	streak: StreakState;
	/** Days on which a freeze was spent; each had due checks. */
	spentDays: LocalDay[];
	brokenDays: LocalDay[];
	days: DayQuests[];
	badges: BadgeAward[];
}

/** The goal days of a log, each with the first session finished on it. */
export function goalDaysOf(
	log: GameLog,
	timeZone: string
): Map<LocalDay, GameLog['sessions'][number]> {
	const days = new Map<LocalDay, GameLog['sessions'][number]>();
	const sessions = [...log.sessions].sort(
		(a, b) => a.finishedAt.getTime() - b.finishedAt.getTime() || (a.id < b.id ? -1 : 1)
	);
	for (const session of sessions) {
		const day = localDay(session.finishedAt, timeZone);
		if (!days.has(day)) days.set(day, session);
	}
	return days;
}

/** Milestones that count: the first of each `kind:key`. */
export function firstMilestones(log: GameLog): GameLog['milestones'] {
	const seen = new Set<string>();
	const result: GameLog['milestones'] = [];
	const sorted = [...log.milestones].sort(
		(a, b) =>
			a.at.getTime() - b.at.getTime() ||
			(a.kind + a.key < b.kind + b.key ? -1 : a.kind + a.key > b.kind + b.key ? 1 : 0)
	);
	for (const milestone of sorted) {
		const key = `${milestone.kind}:${milestone.key}`;
		if (seen.has(key)) continue;
		seen.add(key);
		result.push(milestone);
	}
	return result;
}

/**
 * Everything the game layer knows, as a pure function of the log, the facts about each day and
 * the policy. This is the rebuild; the updates after a single attempt or session produce the same
 * rows. Nothing here is read by the status, the schedule or the composer.
 */
export function deriveGame(input: GameInput): GameResult {
	const { userId, timeZone, log, facts, rulesFor, policyVersion } = input;
	const dayRules = rulesFor(policyVersion);
	const events: XpEvent[] = [];

	const attempts = log.attempts.filter((a) => a.outcome !== 'pending').sort(byAttemptOrder);
	const tracker = newTracker();
	const contexts = new Map<string, AttemptContext>();
	const activity = new Map<LocalDay, DayActivity>();
	const attemptsByDay = new Map<LocalDay, GameAttempt[]>();
	const dayOf = (day: LocalDay): DayActivity => {
		let value = activity.get(day);
		if (!value) {
			value = { checks: [], goalDay: false, introductions: 0 };
			activity.set(day, value);
		}
		return value;
	};

	for (const attempt of attempts) {
		const day = localDay(attempt.submittedAt, timeZone);
		const context = contextOf(tracker, attempt, day);
		contexts.set(attempt.id, context);
		events.push(...attemptEvents(attempt, context, rulesFor(attempt.policyVersion), timeZone));
		track(tracker, attempt, context, day);
		const entry = dayOf(day);
		if (attempt.mode === 'check') entry.checks.push({ attempt, context });
		attemptsByDay.set(day, [...(attemptsByDay.get(day) ?? []), attempt]);
	}

	const milestones = firstMilestones(log);
	for (const milestone of milestones) {
		const event = milestoneEvent(milestone, rulesFor(milestone.policyVersion), timeZone);
		if (event) events.push(event);
		if (milestone.kind === 'introduction') dayOf(localDay(milestone.at, timeZone)).introductions++;
	}

	// Streak: one step per goal day, in order.
	const goalDays = goalDaysOf(log, timeZone);
	const goalOrder = [...goalDays.keys()].sort();
	let streak = EMPTY_STREAK;
	const spentDays: LocalDay[] = [];
	const brokenDays: LocalDay[] = [];
	const streakReached: { streak: number; day: LocalDay }[] = [];
	for (const day of goalOrder) {
		const step = applyGoalDay(streak, day, facts.due, dayRules);
		streak = step.state;
		spentDays.push(...step.spent);
		brokenDays.push(...step.broken);
		streakReached.push({ streak: streak.streak, day });
		dayOf(day).goalDay = true;
	}

	// Quests: chosen for every day on which something happened, completed by that day's activity.
	const days: DayQuests[] = [];
	const lastBefore = new Map<string, SkillLast>();
	for (const day of [...activity.keys()].sort()) {
		const reachable = reachableQuests(day, lastBefore.values(), facts, dayRules);
		const chosen = selectDailyQuests(userId, day, reachable, dayRules);
		const completed = completedQuests(chosen, dayOf(day), dayRules);
		days.push({ day, chosen, completed });
		for (const id of completed) {
			events.push({
				kind: 'quest',
				xp: dayRules.quest_xp,
				courseId: null,
				attemptId: null,
				localDay: day,
				sourceKey: `quest:${day}:${id}`,
				policyVersion
			});
		}
		for (const attempt of attemptsByDay.get(day) ?? []) {
			lastBefore.set(attempt.skillId ?? `item:${attempt.itemId}`, {
				day,
				outcome: attempt.outcome
			});
		}
	}

	// Weekly quest: goal days on enough days of a Monday-based week.
	const perWeek = new Map<LocalDay, LocalDay[]>();
	for (const day of goalOrder) {
		const week = weekStart(day);
		perWeek.set(week, [...(perWeek.get(week) ?? []), day]);
	}
	for (const [week, weekDays] of perWeek) {
		const reached = weekDays[dayRules.weekly_goal_days - 1];
		if (reached === undefined) continue;
		events.push({
			kind: 'quest',
			xp: dayRules.weekly_quest_xp,
			courseId: null,
			attemptId: null,
			localDay: reached,
			sourceKey: `quest:weekly:${week}`,
			policyVersion
		});
	}

	const positive = events.filter((event) => event.xp > 0);
	let state = addEventsToState(emptyGameState(policyVersion), positive);
	state = {
		...state,
		streakDays: streak.streak,
		streakBest: streak.best,
		freezesHeld: streak.freezes,
		lastGoalDay: streak.lastGoalDay
	};

	const badges = evaluateBadges({
		log,
		attempts,
		contexts,
		goalDays,
		streakReached,
		milestones,
		rules: dayRules
	});

	return { events: positive, state, streak, spentDays, brokenDays, days, badges };
}
