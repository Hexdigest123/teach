/** A calendar day in a person's time zone, as `YYYY-MM-DD`. Ordered like text. */
export type LocalDay = string;

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
	let formatter = formatters.get(timeZone);
	if (!formatter) {
		formatter = new Intl.DateTimeFormat('en-US', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit'
		});
		formatters.set(timeZone, formatter);
	}
	return formatter;
}

/** The day of a moment in a time zone. */
export function localDay(at: Date, timeZone: string): LocalDay {
	const parts = formatterFor(timeZone).formatToParts(at);
	const pick = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
	return `${pick('year').padStart(4, '0')}-${pick('month')}-${pick('day')}`;
}

function toUtcDays(day: LocalDay): number {
	const [year, month, date] = day.split('-').map(Number) as [number, number, number];
	return Date.UTC(year, month - 1, date) / 86_400_000;
}

function fromUtcDays(days: number): LocalDay {
	return new Date(days * 86_400_000).toISOString().slice(0, 10);
}

export function addDays(day: LocalDay, count: number): LocalDay {
	return fromUtcDays(toUtcDays(day) + count);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: LocalDay, to: LocalDay): number {
	return toUtcDays(to) - toUtcDays(from);
}

/** The Monday of the week that holds the day. */
export function weekStart(day: LocalDay): LocalDay {
	// 1970-01-01 was a Thursday.
	const sinceMonday = (((toUtcDays(day) + 3) % 7) + 7) % 7;
	return addDays(day, -sinceMonday);
}

/** Every day from `from` to `to`, both included. */
export function eachDay(from: LocalDay, to: LocalDay): LocalDay[] {
	const days: LocalDay[] = [];
	for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
	return days;
}
