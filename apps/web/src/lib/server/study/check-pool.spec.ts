import { describe, expect, it } from 'vitest';
import { expectedMinutesBySkill, isCheckItem, mergeSeen } from './check-pool.ts';

describe('the check pool', () => {
	it('takes only items of check templates that are not held out', () => {
		expect(isCheckItem({ purpose: 'check', heldout: false })).toBe(true);
		expect(isCheckItem({ purpose: 'check', heldout: true })).toBe(false);
		for (const purpose of ['probe', 'worked_example', 'practice']) {
			expect(isCheckItem({ purpose, heldout: false })).toBe(false);
		}
	});

	it('plans a check of a skill with the median expected time of its items', () => {
		const minutes = expectedMinutesBySkill([
			{ skillId: 'a', expectedSeconds: 60 },
			{ skillId: 'a', expectedSeconds: 300 },
			{ skillId: 'a', expectedSeconds: 180 },
			{ skillId: 'b', expectedSeconds: 60 },
			{ skillId: 'b', expectedSeconds: 120 }
		]);
		expect(minutes.get('a')).toBe(3);
		expect(minutes.get('b')).toBe(1.5);
		expect(minutes.has('c')).toBe(false);
	});

	it('counts an item as seen at the later of an attempt and a reading', () => {
		const seen = mergeSeen(
			new Map([
				['x', 10],
				['y', 50]
			]),
			new Map([
				['x', 30],
				['z', 5]
			])
		);
		expect([...seen.entries()].sort()).toEqual([
			['x', 30],
			['y', 50],
			['z', 5]
		]);
	});
});
