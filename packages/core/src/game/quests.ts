import type { AttemptOutcome } from '../learning';
import { seededRandom, shuffled } from '../random';
import { daysBetween, type LocalDay } from './day';
import type { GameRules } from './rules';
import type { DayFacts, GameAttempt } from './types';
import { isReturnAfterGap, type AttemptContext } from './xp';

/** The daily quest templates, in the order they are listed and tie-broken. */
export const dailyQuestIds = ['finish_session', 'return_old', 'fix_lapse', 'meet_new'] as const;
export type DailyQuestId = (typeof dailyQuestIds)[number];

/** The last attempt on a skill before a day: when, and how it ended. */
export interface SkillLast {
	day: LocalDay;
	outcome: AttemptOutcome;
}

/**
 * The quests that can be reached on a day. A check can only be due on a day with due checks, a
 * skill can only be introduced on a day on which one is available, and a session needs one of the
 * two.
 */
export function reachableQuests(
	day: LocalDay,
	skillLast: Iterable<SkillLast>,
	facts: DayFacts,
	rules: Pick<GameRules, 'check_return_gap_days'>
): DailyQuestId[] {
	const due = facts.due.has(day);
	const introducible = facts.introducible.has(day);
	let old = false;
	let lapsed = false;
	for (const last of skillLast) {
		if (daysBetween(last.day, day) >= rules.check_return_gap_days) old = true;
		if (last.outcome === 'incorrect') lapsed = true;
	}
	const reachable: DailyQuestId[] = [];
	if (due || introducible) reachable.push('finish_session');
	if (due && old) reachable.push('return_old');
	if (due && lapsed) reachable.push('fix_lapse');
	if (introducible) reachable.push('meet_new');
	return reachable;
}

/** A 32-bit hash of text (FNV-1a), the seed of a day's choice. */
function hashSeed(text: string): number {
	let hash = 0x811c9dc5;
	for (let index = 0; index < text.length; index++) {
		hash ^= text.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
}

/** Up to `quests_per_day` of the reachable quests, chosen by a seed of person and day. */
export function selectDailyQuests(
	userId: string,
	day: LocalDay,
	reachable: readonly DailyQuestId[],
	rules: Pick<GameRules, 'quests_per_day'>
): DailyQuestId[] {
	const ordered = dailyQuestIds.filter((id) => reachable.includes(id));
	const chosen = shuffled(seededRandom(hashSeed(`${userId}|${day}`)), ordered).slice(
		0,
		Math.max(0, rules.quests_per_day)
	);
	return dailyQuestIds.filter((id) => chosen.includes(id));
}

/** What a person did on one day, as far as the quests read it. */
export interface DayActivity {
	checks: { attempt: GameAttempt; context: AttemptContext }[];
	goalDay: boolean;
	introductions: number;
}

/** The chosen quests that the day's activity completes. */
export function completedQuests(
	chosen: readonly DailyQuestId[],
	activity: DayActivity,
	rules: GameRules
): DailyQuestId[] {
	return chosen.filter((id) => {
		switch (id) {
			case 'finish_session':
				return activity.goalDay;
			case 'return_old':
				return activity.checks.some(({ attempt, context }) =>
					isReturnAfterGap(attempt, context, rules)
				);
			case 'fix_lapse':
				return activity.checks.some(
					({ attempt, context }) =>
						attempt.outcome === 'correct' && context.previous?.outcome === 'incorrect'
				);
			case 'meet_new':
				return activity.introductions > 0;
		}
	});
}
