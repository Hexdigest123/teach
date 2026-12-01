import { describe, expect, it } from 'vitest';
import {
	parsePlan,
	planJson,
	planOfSegment,
	relearningDone,
	relearningNeeded,
	relearningSegments
} from './plan.ts';

describe('relearning after a failed check', () => {
	const attempts = [
		{ itemId: 'i1', skillId: 'a', outcome: 'correct' },
		{ itemId: 'i2', skillId: 'b', outcome: 'incorrect' },
		{ itemId: 'i3', skillId: 'c', outcome: 'partial' },
		{ itemId: 'i4', skillId: 'b', outcome: 'incorrect' },
		{ itemId: 'i5', skillId: 'd', outcome: 'inconclusive' }
	];

	it('adds one practice segment per failed skill, in the order they failed', () => {
		const segments = relearningSegments(attempts, 2);
		expect(segments.map((segment) => [segment.skillId, segment.count, segment.avoid])).toEqual([
			['b', 2, ['i2', 'i4']],
			['c', 2, ['i3']]
		]);
		expect(segments.every((segment) => segment.mode === 'practice' && segment.relearning)).toBe(
			true
		);
	});

	it('adds nothing under version 1 (no relearning tasks)', () => {
		expect(relearningSegments(attempts, 0)).toEqual([]);
	});

	it('keeps the relearning flag and the failed items through the stored plan', () => {
		const [segment] = relearningSegments(attempts, 2);
		const plan = parsePlan(planJson(planOfSegment(segment, [], segment.count)));
		expect(plan).toMatchObject({ relearning: true, avoid: ['i2', 'i4'], target: 2, skillId: 'b' });
		expect(parsePlan(planJson({ itemIds: ['x'] }))).toMatchObject({ relearning: false, avoid: [] });
	});

	it('ends at the first correct answer or at the limit', () => {
		const plan = { itemIds: ['p1'], target: 2 };
		expect(relearningDone(plan, [{ itemId: 'p1', outcome: 'incorrect' }])).toBe(false);
		expect(relearningDone(plan, [{ itemId: 'p1', outcome: 'correct' }])).toBe(true);
		expect(relearningDone({ itemIds: ['p1', 'p2'], target: 2 }, [])).toBe(true);
	});

	it('plans relearning for a check still pending and keeps the check session in the plan', () => {
		const withPending = [...attempts, { itemId: 'i6', skillId: 'e', outcome: 'pending' }];
		const segments = relearningSegments(withPending, 2, 'check-session');
		expect(segments.map((segment) => [segment.skillId, segment.avoid])).toEqual([
			['b', ['i2', 'i4']],
			['c', ['i3']],
			['e', ['i6']]
		]);
		const last = segments[2];
		const plan = parsePlan(planJson(planOfSegment(last, [], last.count)));
		expect(plan).toMatchObject({ relearning: true, avoid: ['i6'], checkSession: 'check-session' });
		expect(parsePlan(planJson({ relearning: true })).checkSession).toBeNull();
	});

	it('drops a skill whose pending check was meanwhile decided without a failure', () => {
		expect(relearningNeeded(['i6'], [{ itemId: 'i6', outcome: 'pending' }])).toBe(true);
		expect(relearningNeeded(['i6'], [{ itemId: 'i6', outcome: 'incorrect' }])).toBe(true);
		expect(relearningNeeded(['i6'], [{ itemId: 'i6', outcome: 'correct' }])).toBe(false);
		expect(relearningNeeded(['i6'], [{ itemId: 'i6', outcome: 'inconclusive' }])).toBe(false);
		const both = [
			{ itemId: 'i2', outcome: 'incorrect' },
			{ itemId: 'i4', outcome: 'correct' }
		];
		expect(relearningNeeded(['i2', 'i4'], both)).toBe(true);
		expect(relearningNeeded(['i9'], [{ itemId: 'i1', outcome: 'correct' }])).toBe(true);
	});
});
