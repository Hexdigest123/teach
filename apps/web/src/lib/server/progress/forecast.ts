import { dayDistance, dayInZone, defaultTimes } from '@teach/core';

export interface ForecastDay {
	/** `YYYY-MM-DD` in the learner's time zone. */
	day: string;
	/** Checks due on that day. Today also holds what is overdue. */
	count: number;
	/** The planning time of those checks, in minutes. */
	minutes: number;
}

export interface Forecast {
	days: ForecastDay[];
	/** Of today's count, the checks that were due on an earlier day. */
	overdue: number;
	/** Due after the last day shown. */
	later: number;
}

/** Two weeks without an exam date; with one, the days up to it, and never more than eight weeks. */
export const FORECAST_DEFAULT_DAYS = 14;
export const FORECAST_MAX_DAYS = 56;

export function forecastLength(today: string, examDate: string | null): number {
	if (examDate === null) return FORECAST_DEFAULT_DAYS;
	const days = dayDistance(today, examDate) + 1;
	return Math.min(FORECAST_MAX_DAYS, Math.max(1, days));
}

const addDays = (day: string, days: number): string =>
	new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * The checks due per day: one for each skill whose next check falls on that day of the person's
 * calendar. A skill with nothing planned is not counted, and nothing is smoothed: a heavy day
 * shows as heavy.
 */
export function buildForecast(input: {
	dueAt: readonly (Date | null)[];
	now: Date;
	timeZone: string;
	examDate: string | null;
}): Forecast {
	const today = dayInZone(input.now, input.timeZone);
	const length = forecastLength(today, input.examDate);
	const counts = new Array<number>(length).fill(0);
	let overdue = 0;
	let later = 0;
	for (const due of input.dueAt) {
		if (due === null) continue;
		const offset = dayDistance(today, dayInZone(due, input.timeZone));
		if (offset < 0) {
			overdue += 1;
			counts[0]! += 1;
		} else if (offset >= length) later += 1;
		else counts[offset]! += 1;
	}
	return {
		days: counts.map((count, offset) => ({
			day: addDays(today, offset),
			count,
			minutes: count * defaultTimes.checkMinutes
		})),
		overdue,
		later
	};
}
