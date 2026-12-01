import type { PathNodeState } from '@teach/core';

/**
 * The trail winds from side to side, as the skill path under Skills does: the offset of the
 * n-th node of a unit, in steps. How wide a step is, the trail decides by the room it has.
 */
export const WIND = [0, 1, 2, 1, 0, -1, -2, -1] as const;

export const shift = (index: number): number => WIND[index % WIND.length];

/**
 * The row of the current node is this much taller, in rows, so that the bubble above it does
 * not reach the node before it. The trail draws the rows at the same heights.
 */
export const CURRENT_EXTRA = 0.5;

/** The side a caption goes to: the wider one, away from the offset of the node. */
export const captionSide = (index: number): 'start' | 'end' => (shift(index) > 0 ? 'start' : 'end');

export interface TrailPoint {
	x: number;
	y: number;
}

export interface TrailGeometry {
	/** The centre of each node, x in steps from the middle, y in rows from the top. */
	points: TrailPoint[];
	/** The height of the trail in rows. */
	height: number;
	/** The line through every node, as an svg path in the same units. */
	line: string;
	/** The parts of the line that have been walked: from a passed node to a passed or the current one. */
	walked: string;
}

const curve = (from: TrailPoint, to: TrailPoint) => {
	const middle = (from.y + to.y) / 2;
	return `C${from.x} ${middle} ${to.x} ${middle} ${to.x} ${to.y}`;
};

/** Where the nodes of one unit sit, and the line that joins them. */
export function trailGeometry(states: PathNodeState[]): TrailGeometry {
	const points: TrailPoint[] = [];
	let top = 0;
	states.forEach((state, index) => {
		const extra = state === 'current' ? CURRENT_EXTRA : 0;
		points.push({ x: shift(index), y: top + extra + 0.5 });
		top += 1 + extra;
	});
	let line = '';
	let walked = '';
	points.forEach((point, index) => {
		if (index === 0) {
			line = `M${point.x} ${point.y}`;
			return;
		}
		const before = points[index - 1];
		line += curve(before, point);
		const reached = states[index] === 'done' || states[index] === 'current';
		if (states[index - 1] === 'done' && reached)
			walked += `M${before.x} ${before.y}${curve(before, point)}`;
	});
	return { points, height: top, line, walked };
}
