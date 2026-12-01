import type { PlanTask } from '@teach/core';
import { describe, expect, it } from 'vitest';
import { daysToExam, examIsNear } from './compose.ts';
import { blueprintOf } from './compose.ts';
import { parsePlan, planJson, planOfSegment, segmentsOf } from './plan.ts';

const task = (
	kind: PlanTask['kind'],
	skillId: string,
	extra: Partial<PlanTask> = {}
): PlanTask => ({
	kind,
	skillId,
	minutes: 2,
	reason: 'due',
	hideTopic: kind === 'check',
	...extra
});

describe('the plan of a session', () => {
	it('reads a plan of the first milestone, with the item ids only', () => {
		const plan = parsePlan({ schema_version: 1, itemIds: ['a', 'b'] });
		expect(plan).toMatchObject({
			itemIds: ['a', 'b'],
			hints: {},
			tutored: [],
			rest: [],
			target: null,
			difficulty: 'auto'
		});
	});

	it('keeps the rungs inside the range and drops what is not a plan', () => {
		const plan = parsePlan({
			hints: { a: 9, b: -1, c: 'x', d: 2 },
			itemIds: [1, 'x'],
			tutored: ['a', 3],
			rest: [{ mode: 'nope' }]
		});
		expect(plan.hints).toEqual({ a: 4, b: 0, c: 0, d: 2 });
		expect(plan.itemIds).toEqual(['x']);
		expect(plan.tutored).toEqual(['a']);
		expect(plan.rest).toEqual([]);
		expect(parsePlan(null).itemIds).toEqual([]);
	});

	it('is written and read back the same', () => {
		const written = planJson({
			itemIds: ['a'],
			skillId: 's',
			target: 3,
			difficulty: 'harder',
			parent: 'p'
		});
		expect(parsePlan(written)).toMatchObject({
			itemIds: ['a'],
			skillId: 's',
			target: 3,
			difficulty: 'harder',
			parent: 'p'
		});
	});
});

describe('cutting the composed day into sessions of one mode', () => {
	const pick = (skillId: string) => (skillId === 'gone' ? null : `item-${skillId}`);

	it('puts the checks together, then each introduction with its practice', () => {
		const segments = segmentsOf(
			[
				task('check', 'a'),
				task('check', 'b'),
				task('introduce', 'c', { expertise: 'novice' }),
				task('practice', 'c'),
				task('practice', 'c'),
				task('introduce', 'd', { expertise: 'advanced' }),
				task('practice', 'd')
			],
			pick
		);
		expect(segments.map((s) => [s.mode, s.skillId, s.itemIds, s.count])).toEqual([
			['check', null, ['item-a', 'item-b'], 0],
			['introduce', 'c', [], 0],
			['practice', 'c', [], 2],
			['introduce', 'd', [], 0],
			['practice', 'd', [], 1]
		]);
		expect(segments[1].expertise).toBe('novice');
	});

	it('leaves out a check whose skill has no task to draw', () => {
		expect(segmentsOf([task('check', 'gone'), task('check', 'a')], pick)[0].itemIds).toEqual([
			'item-a'
		]);
		expect(segmentsOf([task('check', 'gone')], pick)).toEqual([]);
	});

	it('makes the first segment the session and hands the rest on', () => {
		const [first, ...rest] = segmentsOf([task('check', 'a'), task('introduce', 'c')], pick);
		const plan = planOfSegment(first, rest, first.count);
		expect(plan).toMatchObject({ itemIds: ['item-a'], composed: true });
		expect(parsePlan(planJson(plan)).rest.map((s) => s.mode)).toEqual(['introduce']);
	});
});

describe('exam mode', () => {
	const now = Date.parse('2026-11-30T12:00:00Z');

	it('is near within two weeks of the exam date', () => {
		expect(daysToExam('2026-12-05', now)).toBe(5);
		expect(examIsNear('2026-12-05', now)).toBe(true);
		expect(examIsNear('2027-03-01', now)).toBe(false);
		expect(examIsNear(null, now)).toBe(false);
		expect(examIsNear('2026-11-01', now)).toBe(false);
	});

	it('draws its blueprint from the tasks the course has, by exam weight', () => {
		const items = [
			{ skillId: 'a', answerType: 'math' },
			{ skillId: 'a', answerType: 'math' },
			{ skillId: 'b', answerType: 'choice' }
		];
		expect(
			blueprintOf(
				items,
				new Map([
					['a', 0.5],
					['b', 0.5]
				])
			)
		).toEqual([
			{ skillId: 'a', answerType: 'math', points: 1 },
			{ skillId: 'b', answerType: 'choice', points: 0.5 }
		]);
		// Without weights every task counts the same.
		expect(
			blueprintOf(
				items,
				new Map([
					['a', 0],
					['b', 0]
				])
			).map((cell) => cell.points)
		).toEqual([2, 1]);
	});
});
