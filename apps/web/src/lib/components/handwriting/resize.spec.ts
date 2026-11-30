import { describe, expect, it } from 'vitest';
import { fitInto, maxEdge } from './resize.ts';

describe('fitInto', () => {
	it('leaves a small picture alone and scales a large one to the longest edge', () => {
		expect(fitInto(800, 600)).toEqual({ width: 800, height: 600 });
		expect(fitInto(4000, 3000)).toEqual({ width: maxEdge, height: 1500 });
		expect(fitInto(3000, 4000)).toEqual({ width: 1500, height: maxEdge });
	});

	it('never makes an edge smaller than one pixel', () => {
		expect(fitInto(100_000, 1)).toEqual({ width: maxEdge, height: 1 });
	});
});
