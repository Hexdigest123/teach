import { describe, expect, it } from 'vitest';
import { captionSide, CURRENT_EXTRA, shift, trailGeometry, WIND } from './layout.ts';

describe('the wind of the lesson path', () => {
	it('swings out to two steps on either side and comes back', () => {
		expect(Array.from({ length: 10 }, (_, index) => shift(index))).toEqual([
			0, 1, 2, 1, 0, -1, -2, -1, 0, 1
		]);
		expect(Math.max(...WIND)).toBe(2);
		expect(Math.min(...WIND)).toBe(-2);
	});

	it('puts a caption on the side with more room', () => {
		expect(captionSide(2)).toBe('start');
		expect(captionSide(6)).toBe('end');
		expect(captionSide(0)).toBe('end');
	});
});

describe('trailGeometry', () => {
	it('gives the current node a taller row and centres each node in its last row', () => {
		const { points, height } = trailGeometry(['done', 'current', 'locked']);
		expect(points.map((point) => point.y)).toEqual([0.5, 1.5 + CURRENT_EXTRA, 2.5 + CURRENT_EXTRA]);
		expect(points.map((point) => point.x)).toEqual([0, 1, 2]);
		expect(height).toBe(3 + CURRENT_EXTRA);
	});

	it('walks the line from passed nodes up to the current one, and no further', () => {
		const { line, walked } = trailGeometry(['done', 'done', 'current', 'locked']);
		expect(line.match(/C/g)).toHaveLength(3);
		expect(walked.match(/M/g)).toHaveLength(2);
		expect(trailGeometry(['done', 'current', 'locked', 'locked']).walked.match(/M/g)).toHaveLength(
			1
		);
	});

	it('has nothing walked before the first node is passed', () => {
		expect(trailGeometry(['current', 'locked']).walked).toBe('');
		expect(trailGeometry([]).line).toBe('');
	});
});
