import { describe, expect, it } from 'vitest';
import { buildBoard, weeklyXp, type BoardMember } from './board';

// 2026-11-30 is a Monday.
const monday = '2026-11-30';

const member = (name: string, ...days: [string, number][]): BoardMember => ({
	userId: `id-${name}`,
	name,
	days: days.map(([day, xp]) => ({ day, xp }))
});

describe('weeklyXp', () => {
	it('caps every day and adds events of one day first', () => {
		expect(
			weeklyXp(
				[
					{ day: monday, xp: 200 },
					{ day: monday, xp: 200 },
					{ day: '2026-12-01', xp: 100 }
				],
				monday,
				300
			)
		).toBe(400);
	});

	it('counts only the days of the week', () => {
		expect(
			weeklyXp(
				[
					{ day: '2026-11-29', xp: 50 },
					{ day: '2026-12-06', xp: 50 },
					{ day: '2026-12-07', xp: 50 }
				],
				monday,
				300
			)
		).toBe(50);
	});

	it('lets a steady week outrun one long day', () => {
		const steady = weeklyXp(
			[monday, '2026-12-01', '2026-12-02'].map((day) => ({ day, xp: 200 })),
			monday,
			300
		);
		const burst = weeklyXp([{ day: monday, xp: 5000 }], monday, 300);
		expect(steady).toBeGreaterThan(burst);
	});
});

describe('buildBoard', () => {
	const people = [
		member('Ada', [monday, 90]),
		member('Ben', [monday, 80]),
		member('Cleo', [monday, 70]),
		member('Dan', [monday, 60]),
		member('Eve', [monday, 50]),
		member('Finn', [monday, 40]),
		member('Gus', [monday, 30])
	];

	it('shows the top three alone to someone in it', () => {
		const board = buildBoard({
			members: people,
			viewerId: 'id-Ben',
			today: '2026-12-02',
			dailyCap: 300
		});
		expect(board?.top.map((row) => row.name)).toEqual(['Ada', 'Ben', 'Cleo']);
		expect(board?.nearby).toEqual([]);
		expect(board?.top[1]?.you).toBe(true);
	});

	it('shows the top three plus the neighbours of someone further down', () => {
		const board = buildBoard({
			members: people,
			viewerId: 'id-Finn',
			today: monday,
			dailyCap: 300
		});
		expect(board?.nearby.map((row) => row.name)).toEqual(['Eve', 'Finn', 'Gus']);
		expect(board?.hidden).toBe(1);
		expect(board?.total).toBe(7);
	});

	it('has no gap when the viewer is fourth', () => {
		const board = buildBoard({ members: people, viewerId: 'id-Dan', today: monday, dailyCap: 300 });
		expect(board?.nearby.map((row) => row.name)).toEqual(['Dan', 'Eve']);
		expect(board?.hidden).toBe(0);
	});

	it('gives equal XP an equal rank', () => {
		const board = buildBoard({
			members: [
				member('Ada', [monday, 10]),
				member('Ben', [monday, 10]),
				member('Cleo', [monday, 5])
			],
			viewerId: 'id-Cleo',
			today: monday,
			dailyCap: 300
		});
		expect(board?.top.map((row) => row.rank)).toEqual([1, 1, 3]);
	});

	it('is null for someone who has not joined, and shows nobody else to them', () => {
		expect(
			buildBoard({ members: people, viewerId: 'id-Hal', today: monday, dailyCap: 300 })
		).toBeNull();
	});

	it('exposes a display name, a rank and weekly XP, and nothing else', () => {
		const board = buildBoard({ members: people, viewerId: 'id-Gus', today: monday, dailyCap: 300 });
		const rows = [...(board?.top ?? []), ...(board?.nearby ?? [])];
		for (const row of rows) {
			expect(Object.keys(row).sort()).toEqual(['name', 'rank', 'weeklyXp', 'you']);
		}
		expect(JSON.stringify(board)).not.toContain('id-');
	});

	it('counts a person with no events at zero', () => {
		const board = buildBoard({
			members: [member('Ada', [monday, 10]), member('Zed')],
			viewerId: 'id-Zed',
			today: monday,
			dailyCap: 300
		});
		expect(board?.top.map((row) => row.weeklyXp)).toEqual([10, 0]);
	});
});
