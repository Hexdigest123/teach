import { describe, expect, it } from 'vitest';
import { computePlacement } from './popover-position.ts';

const viewport = { width: 360, height: 640 };
const trigger = (top: number, left: number, width = 100) => ({
	top,
	bottom: top + 40,
	left,
	right: left + width
});

describe('computePlacement', () => {
	it('opens below the control and lines up with its start edge', () => {
		const placement = computePlacement({
			trigger: trigger(10, 20),
			popover: { width: 160, height: 120 },
			viewport
		});
		expect(placement).toMatchObject({ left: 20, top: 54, side: 'below' });
	});

	it('lines up with the end edge when asked to', () => {
		const placement = computePlacement({
			trigger: trigger(10, 200),
			popover: { width: 160, height: 120 },
			viewport,
			align: 'end'
		});
		expect(placement.left).toBe(140);
	});

	it('stays inside the viewport on both sides', () => {
		const right = computePlacement({
			trigger: trigger(10, 300),
			popover: { width: 200, height: 50 },
			viewport
		});
		expect(right.left).toBe(152);
		const left = computePlacement({
			trigger: trigger(10, 0, 20),
			popover: { width: 200, height: 50 },
			viewport,
			align: 'end'
		});
		expect(left.left).toBe(8);
	});

	it('is never wider than the viewport allows', () => {
		const placement = computePlacement({
			trigger: trigger(10, 0),
			popover: { width: 900, height: 50 },
			viewport
		});
		expect(placement.left).toBe(8);
	});

	it('opens above when it does not fit below and there is more room above', () => {
		const placement = computePlacement({
			trigger: trigger(560, 20),
			popover: { width: 160, height: 200 },
			viewport
		});
		expect(placement.side).toBe('above');
		expect(placement.top).toBe(560 - 4 - 200);
	});

	it('stays below when it does not fit but there is more room below', () => {
		const placement = computePlacement({
			trigger: trigger(10, 20),
			popover: { width: 160, height: 2000 },
			viewport
		});
		expect(placement.side).toBe('below');
		expect(placement.maxHeight).toBe(640 - 50 - 4 - 8);
	});

	it('limits the height to the room on the side it opens to', () => {
		const placement = computePlacement({
			trigger: trigger(300, 20),
			popover: { width: 160, height: 2000 },
			viewport
		});
		expect(placement.side).toBe('below');
		expect(placement.top + placement.maxHeight).toBeLessThanOrEqual(640 - 8);
	});
});
