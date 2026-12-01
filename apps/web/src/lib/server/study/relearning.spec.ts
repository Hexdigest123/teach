import { describe, expect, it } from 'vitest';
import { parsePlan, planJson, planOfSegment, relearningDone, relearningSegments } from './plan.ts';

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
});
