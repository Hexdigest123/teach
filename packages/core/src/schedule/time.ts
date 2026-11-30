/** Calendar helpers on `YYYY-MM-DD` day strings and on milliseconds. All of them are UTC. */

export const DAY_MS = 86_400_000;

const dayPattern = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The start of a `YYYY-MM-DD` day in UTC, in milliseconds. Throws on anything that is not a day. */
export function dayStart(day: string): number {
	const match = dayPattern.exec(day);
	if (!match) throw new RangeError(`not a day: ${day}`);
	const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
	if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== day) {
		throw new RangeError(`not a day: ${day}`);
	}
	return time;
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export const daysBetween = (from: string, to: string): number =>
	Math.round((dayStart(to) - dayStart(from)) / DAY_MS);

/** The `YYYY-MM-DD` day of an instant, in UTC. */
export const utcDay = (at: number | Date): string => new Date(at).toISOString().slice(0, 10);

/** The `YYYY-MM-DD` day of an instant in a time zone; falls back to UTC for an unknown zone. */
export function dayInZone(at: number | Date, timeZone: string): string {
	try {
		const parts = new Intl.DateTimeFormat('en-CA', {
			timeZone,
			year: 'numeric',
			month: '2-digit',
			day: '2-digit'
		}).format(new Date(at));
		return dayPattern.test(parts) ? parts : utcDay(at);
	} catch {
		return utcDay(at);
	}
}
