import { addDays, weekStart, type LocalDay } from '../game/day';

/** The XP one person earned on one local day in the course. Several entries of a day add up. */
export interface BoardDay {
	day: LocalDay;
	xp: number;
}

/** One person who joined the board, with their XP events of the course. */
export interface BoardMember {
	userId: string;
	name: string;
	days: readonly BoardDay[];
}

/**
 * A line of the board. It carries a display name and the XP of the week, a rank and whether it
 * is the viewer. It carries no user id, no email and nothing else: whatever is not here cannot
 * be sent to a page.
 */
export interface BoardRow {
	rank: number;
	name: string;
	weeklyXp: number;
	you: boolean;
}

export interface Board {
	/** The Monday of the week the board counts. */
	week: LocalDay;
	/** The first three, fewer when fewer people joined. */
	top: BoardRow[];
	/** The viewer and the person above and below them when the viewer is not among the top three. */
	nearby: BoardRow[];
	/** Rows between the top three and the nearby ones that are not shown. */
	hidden: number;
	/** The number of people who joined. */
	total: number;
}

/**
 * The XP of a week: each day counts at most `dailyCap`, so that one long session cannot outrun a
 * steady week. Days outside the week from `week` on are ignored.
 */
export function weeklyXp(days: readonly BoardDay[], week: LocalDay, dailyCap: number): number {
	const last = addDays(week, 6);
	const perDay = new Map<LocalDay, number>();
	for (const entry of days) {
		if (entry.day < week || entry.day > last || entry.xp <= 0) continue;
		perDay.set(entry.day, (perDay.get(entry.day) ?? 0) + entry.xp);
	}
	let sum = 0;
	for (const xp of perDay.values()) sum += Math.min(xp, dailyCap);
	return sum;
}

export const BOARD_TOP = 3;

/**
 * The board of one course for one viewer: the top three, and when the viewer is further down,
 * the viewer with one neighbour on each side. People with the same XP share a rank. The order is
 * XP, then name, then id, so that the same data always gives the same board.
 *
 * Returns null when the viewer did not join: the board is for the people who joined, and a
 * person who did not has no place on it and sees nothing of it.
 */
export function buildBoard(input: {
	members: readonly BoardMember[];
	viewerId: string;
	/** Any day of the week to count; the board counts the week that holds it. */
	today: LocalDay;
	dailyCap: number;
}): Board | null {
	const week = weekStart(input.today);
	const scored = input.members
		.map((member) => ({
			userId: member.userId,
			name: member.name,
			weeklyXp: weeklyXp(member.days, week, input.dailyCap)
		}))
		.sort(
			(a, b) =>
				b.weeklyXp - a.weeklyXp ||
				(a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
				(a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0)
		);
	if (!scored.some((entry) => entry.userId === input.viewerId)) return null;

	let previousXp = -1;
	let previousRank = 0;
	const rows = scored.map((entry, index) => {
		const rank = entry.weeklyXp === previousXp ? previousRank : index + 1;
		previousXp = entry.weeklyXp;
		previousRank = rank;
		return {
			userId: entry.userId,
			row: {
				rank,
				name: entry.name,
				weeklyXp: entry.weeklyXp,
				you: entry.userId === input.viewerId
			} satisfies BoardRow
		};
	});

	const top = rows.slice(0, BOARD_TOP).map((entry) => entry.row);
	const at = rows.findIndex((entry) => entry.userId === input.viewerId);
	if (at < BOARD_TOP) return { week, top, nearby: [], hidden: 0, total: rows.length };

	const from = Math.max(BOARD_TOP, at - 1);
	const to = Math.min(rows.length, at + 2);
	return {
		week,
		top,
		nearby: rows.slice(from, to).map((entry) => entry.row),
		hidden: from - BOARD_TOP,
		total: rows.length
	};
}
