import { describe, expect, it } from 'vitest';
import { centreOn, fitView, inView, maxZoom, startView, zoomAt } from './map-view.ts';

describe('the view of the skill map', () => {
	it('keeps the point under the pointer where it is when zooming', () => {
		const view = { x: 40, y: -120, k: 1 };
		const next = zoomAt(view, 1.5, 300, 200);
		// The point of the graph under (300, 200) before and after.
		expect((300 - view.x) / view.k).toBeCloseTo((300 - next.x) / next.k);
		expect((200 - view.y) / view.k).toBeCloseTo((200 - next.y) / next.k);
		expect(zoomAt(view, 100, 0, 0).k).toBe(maxZoom);
	});

	it('fits the whole graph in the viewport and centres it', () => {
		const view = fitView(2000, 1000, 1000, 800);
		expect(view.k).toBeCloseTo(968 / 2000);
		expect(view.x + 2000 * view.k + view.x).toBeCloseTo(1000);
		expect(fitView(200, 100, 1000, 800).k).toBe(1);
	});

	it('starts large enough to read, and centres a small graph', () => {
		expect(startView(3000, 4000, 1000, 800)).toEqual({ k: 0.75, x: 0, y: 0 });
		expect(startView(400, 300, 1000, 800)).toEqual({ k: 1, x: 300, y: 250 });
	});

	it('brings a skill into the middle and knows when it is out of view', () => {
		const box = { x: 1500, y: 2000, w: 200, h: 50 };
		const away = { x: 0, y: 0, k: 1 };
		expect(inView(away, box, 1000, 800)).toBe(false);
		const there = centreOn(box, 1000, 800, 1);
		expect(inView(there, box, 1000, 800)).toBe(true);
		expect(there.x + (box.x + box.w / 2) * there.k).toBeCloseTo(500);
	});
});
