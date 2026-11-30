/** A date as a person types it in a date field: year, month and day, and a day that exists. */
export function parseDateOnly(value: string): string | null {
	const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
	if (match === null) return null;
	const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
	const date = new Date(Date.UTC(year, month - 1, day));
	const real =
		date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
	return real && year >= 2000 && year <= 2100 ? value : null;
}

/** Today's date in a time zone, as `YYYY-MM-DD`. */
export function dateIn(timeZone: string, now: Date): string {
	try {
		return new Intl.DateTimeFormat('en-CA', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit'
		}).format(now);
	} catch {
		return now.toISOString().slice(0, 10);
	}
}

/**
 * The whole days from today to an exam date, in the person's time zone: 0 on the day itself,
 * negative once it has passed. Null without a date.
 */
export function daysUntil(examDate: string | null, now: Date, timeZone: string): number | null {
	if (examDate === null) return null;
	const [from, to] = [dateIn(timeZone, now), examDate].map((value) => {
		const [year, month, day] = value.split('-').map(Number);
		return Date.UTC(year!, month! - 1, day!);
	});
	return Math.round((to! - from!) / 86_400_000);
}
