import { localDay, type LocalDay } from '../game/day';
import { defaultTimes } from '../composer/types';

/** The default time of the reminder, 18:00, as minutes after local midnight. */
export const DEFAULT_REMINDER_MINUTE = 18 * 60;

/** How long after the chosen time a late worker may still send the reminder of the day. */
export const REMINDER_LATE_MINUTES = 180;

const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** `HH:MM` as minutes after midnight, or null for anything else. */
export function parseTimeOfDay(text: string): number | null {
	const match = timePattern.exec(text);
	return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

export function formatTimeOfDay(minute: number): string {
	const hours = Math.floor(minute / 60);
	return `${String(hours).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

/** Minutes after midnight on the clock of a time zone at a moment. */
export function minuteOfDay(at: Date, timeZone: string): number {
	let formatter = clockFormatters.get(timeZone);
	if (!formatter) {
		formatter = new Intl.DateTimeFormat('en-GB', {
			timeZone,
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: 'h23'
		});
		clockFormatters.set(timeZone, formatter);
	}
	const parts = formatter.formatToParts(at);
	const pick = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
	return (pick('hour') % 24) * 60 + pick('minute');
}

export interface ReminderInput {
	enabled: boolean;
	/** The chosen time, in minutes after local midnight. */
	reminderMinute: number;
	timeZone: string;
	now: Date;
	/** The local day of the last reminder sent, or null. */
	lastSentDay: LocalDay | null;
	/** Checks due now, summed over the person's courses with reminders on. */
	dueCount: number;
}

export type ReminderDecision =
	| { send: true; day: LocalDay }
	| {
			send: false;
			day: LocalDay;
			reason: 'disabled' | 'nothing_due' | 'already_sent' | 'too_early' | 'too_late';
	  };

/**
 * Whether a reminder goes out now. Only when the person wants them, something is due, none was
 * sent on this local day, and the clock of the person is within `REMINDER_LATE_MINUTES` after
 * their chosen time. The last rule is what makes a worker that was down for a day send nothing
 * in the middle of the night.
 */
export function decideReminder(input: ReminderInput): ReminderDecision {
	const day = localDay(input.now, input.timeZone);
	if (!input.enabled) return { send: false, day, reason: 'disabled' };
	if (input.dueCount <= 0) return { send: false, day, reason: 'nothing_due' };
	if (input.lastSentDay === day) return { send: false, day, reason: 'already_sent' };
	const clock = minuteOfDay(input.now, input.timeZone);
	if (clock < input.reminderMinute) return { send: false, day, reason: 'too_early' };
	if (clock > input.reminderMinute + REMINDER_LATE_MINUTES) {
		return { send: false, day, reason: 'too_late' };
	}
	return { send: true, day };
}

/** The minutes the due checks take, rounded up to a whole minute and at least one. */
export function dueMinutes(count: number, perCheck: number = defaultTimes.checkMinutes): number {
	return Math.max(1, Math.ceil(count * perCheck));
}
