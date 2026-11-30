import { describe, expect, it } from 'vitest';
import { backupName, backupTime, isoWeek, selectRetained } from './retention';

const at = (iso: string) => backupName(new Date(iso));

describe('backup names', () => {
	it('round trip, and refuse what is not a name', () => {
		const name = at('2026-11-30T02:15:09Z');
		expect(name).toBe('teach-20261130T021509Z');
		expect(backupTime(name)?.toISOString()).toBe('2026-11-30T02:15:09.000Z');
		for (const other of [
			'teach-20261301T000000Z',
			'manifest.json',
			'.teach-20261130T021509Z.partial',
			'teach-1'
		]) {
			expect(backupTime(other)).toBeUndefined();
		}
	});

	it('numbers the ISO weeks across the new year', () => {
		expect(isoWeek(new Date('2026-12-31T12:00:00Z'))).toBe('2026-W53');
		expect(isoWeek(new Date('2027-01-03T12:00:00Z'))).toBe('2026-W53');
		expect(isoWeek(new Date('2027-01-04T12:00:00Z'))).toBe('2027-W01');
	});
});

describe('retention', () => {
	// One backup a night for 100 nights, ending on 2026-11-30.
	const nightly = Array.from({ length: 100 }, (_, index) =>
		at(new Date(Date.UTC(2026, 10, 30, 2, 0, 0) - index * 86_400_000).toISOString())
	);

	it('keeps 14 days and 8 weeks of a nightly series', () => {
		const kept = selectRetained(nightly, { daily: 14, weekly: 8 });
		const days = nightly.slice(0, 14);
		expect(days.every((name) => kept.has(name))).toBe(true);
		// The weeks before the last 14 days add one backup each, the newest of the week.
		expect(kept.size).toBeGreaterThanOrEqual(14);
		expect(kept.size).toBeLessThanOrEqual(14 + 8);
		expect(kept.has(nightly[99] as string)).toBe(false);
		expect(kept.has(nightly[0] as string)).toBe(true);
		const oldest = [...kept].sort()[0] as string;
		expect(backupTime(oldest)!.getTime()).toBeGreaterThan(Date.UTC(2026, 8, 1));
	});

	it('keeps one backup a day and always the newest', () => {
		const twice = [
			at('2026-11-30T02:00:00Z'),
			at('2026-11-30T14:00:00Z'),
			at('2026-11-29T02:00:00Z')
		];
		const kept = selectRetained(twice, { daily: 1, weekly: 1 });
		expect([...kept]).toEqual([at('2026-11-30T14:00:00Z')]);
	});

	it('never selects names that are not backups', () => {
		const kept = selectRetained(['notes.txt', at('2026-11-30T02:00:00Z')], { daily: 1, weekly: 1 });
		expect(kept.has('notes.txt')).toBe(false);
		expect(selectRetained([], { daily: 14, weekly: 8 }).size).toBe(0);
	});
});
