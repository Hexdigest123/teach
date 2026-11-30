import { m } from '#lib/paraglide/messages.js';

/*
 * The fixed strings of the game screens, with the numbers filled in. One and many are two
 * messages each, because the languages of the app say them differently.
 */

export interface Forecast {
	dueCount: number;
	dueMinutes: number;
	newSkills: number;
	/** Whole days until the next check, when none is due. */
	nextInDays: number | null;
}

/**
 * The greeting of the Today screen: the honest forecast. It names minutes and skills that come
 * back, and says nothing about a streak: a reminder never shames and never mentions one at risk.
 */
export function greeting(forecast: Forecast): string {
	const { dueCount, dueMinutes, newSkills, nextInDays } = forecast;
	if (dueCount > 0) {
		const minutes = Math.max(1, dueMinutes);
		return [
			minutes === 1 ? m.game_greeting_minutes_one() : m.game_greeting_minutes_other({ minutes }),
			dueCount === 1
				? m.game_greeting_skills_one()
				: m.game_greeting_skills_other({ count: dueCount })
		].join(' ');
	}
	const parts = [m.game_greeting_none()];
	if (nextInDays !== null)
		parts.push(
			nextInDays === 1
				? m.game_greeting_next_one()
				: m.game_greeting_next_other({ days: nextInDays })
		);
	if (newSkills > 0)
		parts.push(
			newSkills === 1 ? m.game_greeting_new_one() : m.game_greeting_new_other({ count: newSkills })
		);
	return parts.join(' ');
}

/** With the game elements off, the greeting is one plain line. */
export function plainLine(forecast: Forecast): string {
	return forecast.dueCount > 0
		? m.game_session_line({ minutes: Math.max(1, forecast.dueMinutes) })
		: m.game_greeting_none();
}

export const streakText = (days: number): string =>
	days === 0
		? m.game_streak_start()
		: days === 1
			? m.game_streak_days_one()
			: m.game_streak_days_other({ days });

export const dueText = (count: number, minutes: number): string =>
	count === 1
		? m.game_card_due_one({ minutes: Math.max(1, minutes) })
		: m.game_card_due_other({ count, minutes: Math.max(1, minutes) });

export const nextText = (days: number): string =>
	days === 1 ? m.game_card_next_one() : m.game_card_next_other({ days });

export const newSkillsText = (count: number): string =>
	count === 1 ? m.game_card_new_one() : m.game_card_new_other({ count });

export const questText: Record<
	'finish_session' | 'return_old' | 'fix_lapse' | 'meet_new',
	() => string
> = {
	finish_session: () => m.game_quest_finish_session(),
	return_old: () => m.game_quest_return_old(),
	fix_lapse: () => m.game_quest_fix_lapse(),
	meet_new: () => m.game_quest_meet_new()
};

export const questGlyph = {
	finish_session: 'session',
	return_old: 'return',
	fix_lapse: 'repair',
	meet_new: 'seed'
} as const;
