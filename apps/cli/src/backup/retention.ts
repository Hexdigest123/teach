/** The names of backup directories are `teach-` and the UTC time they were made, to the second. */
const namePattern = /^teach-(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;

export function backupName(date: Date): string {
	const p = (n: number, width = 2) => String(n).padStart(width, '0');
	return `teach-${p(date.getUTCFullYear(), 4)}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}T${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}Z`;
}

/** The time in a backup name, or undefined when the name is not one. */
export function backupTime(name: string): Date | undefined {
	const match = namePattern.exec(name);
	if (match === null) return undefined;
	const [, y, mo, d, h, mi, s] = match.map(Number) as [
		number,
		number,
		number,
		number,
		number,
		number,
		number
	];
	const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
	return backupName(date) === name ? date : undefined;
}

/** The ISO week of a UTC date as `2026-W49`, for grouping. */
export function isoWeek(date: Date): string {
	const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
	// The Thursday of this week decides which year the week belongs to.
	day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
	const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
	const week = Math.ceil(((day.getTime() - yearStart) / 86_400_000 + 1) / 7);
	return `${day.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export interface Retention {
	/** How many days to keep one backup of: the newest of each day. */
	daily: number;
	/** How many weeks to keep one backup of: the newest of each week. */
	weekly: number;
}

export const defaultRetention: Retention = { daily: 14, weekly: 8 };

/**
 * Which of these backups stay: the newest of each of the last `daily` days that have one, and the
 * newest of each of the last `weekly` weeks that have one. The newest backup always stays. Names
 * that are not backups are never in the result and so are never the ones to remove.
 */
export function selectRetained(names: readonly string[], retention: Retention): Set<string> {
	const dated = names
		.map((name) => ({ name, time: backupTime(name) }))
		.filter((entry): entry is { name: string; time: Date } => entry.time !== undefined)
		.sort((a, b) => b.time.getTime() - a.time.getTime());
	const keep = new Set<string>();
	const newest = dated[0];
	if (newest !== undefined) keep.add(newest.name);

	const days = new Set<string>();
	const weeks = new Set<string>();
	for (const entry of dated) {
		const day = entry.time.toISOString().slice(0, 10);
		if (!days.has(day) && days.size < retention.daily) {
			days.add(day);
			keep.add(entry.name);
		}
		const week = isoWeek(entry.time);
		if (!weeks.has(week) && weeks.size < retention.weekly) {
			weeks.add(week);
			keep.add(entry.name);
		}
	}
	return keep;
}
