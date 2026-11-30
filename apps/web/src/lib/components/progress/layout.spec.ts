import { describe, expect, it } from 'vitest';
import { layoutMap, mixedUpWith, neighbour, wrapLabel, type MapEdge } from './layout.ts';

const skills = [
	{ id: 'a', stage: 1 },
	{ id: 'b', stage: 1 },
	{ id: 'c', stage: 2 },
	{ id: 'd', stage: 2 },
	{ id: 'e', stage: 3 }
];
const edges: MapEdge[] = [
	{ from: 'a', to: 'd', type: 'requires' },
	{ from: 'b', to: 'c', type: 'requires' },
	{ from: 'c', to: 'e', type: 'requires' },
	{ from: 'c', to: 'd', type: 'confusable' }
];

describe('the layout of the skill map', () => {
	const layout = layoutMap(skills, edges);
	const at = (id: string) => layout.nodes.find((node) => node.id === id)!;

	it('puts each stage in a column and gives every skill a place of its own', () => {
		expect(layout.nodes).toHaveLength(5);
		expect(at('a').x).toBe(at('b').x);
		expect(at('c').x).toBeGreaterThan(at('a').x);
		expect(at('e').x).toBeGreaterThan(at('c').x);
		const places = new Set(layout.nodes.map((node) => `${node.x}/${node.y}`));
		expect(places.size).toBe(5);
		expect(layout.width).toBeGreaterThan(at('e').x);
		expect(layout.height).toBeGreaterThan(at('b').y);
	});

	it('orders a column so that edges do not cross when they need not', () => {
		// a feeds d and b feeds c, so the order of the second column follows the first
		const first = [at('a'), at('b')].sort((x, y) => x.y - y.y).map((node) => node.id);
		const second = [at('c'), at('d')].sort((x, y) => x.y - y.y).map((node) => node.id);
		expect(first.indexOf('a') < first.indexOf('b')).toBe(second.indexOf('d') < second.indexOf('c'));
	});

	it('moves with the arrow keys through the map and stops at its edges', () => {
		expect(neighbour(layout, 'a', 'right')).not.toBeNull();
		expect(neighbour(layout, 'a', 'left')).toBeNull();
		const lower = at('a').y > at('b').y ? 'a' : 'b';
		const upper = lower === 'a' ? 'b' : 'a';
		expect(neighbour(layout, upper, 'down')).toBe(lower);
		expect(neighbour(layout, lower, 'up')).toBe(upper);
		expect(neighbour(layout, upper, 'up')).toBeNull();
		expect(neighbour(layout, 'e', 'right')).toBeNull();
		expect(neighbour(layout, 'zzz', 'right')).toBeNull();
	});

	it('copes with an empty course and a course without edges', () => {
		expect(layoutMap([], []).nodes).toEqual([]);
		const alone = layoutMap([{ id: 'x', stage: 1 }], []);
		expect(alone.nodes).toHaveLength(1);
	});
});

describe('the labels of the map', () => {
	it('finds what a skill is mixed up with, from either end of the edge', () => {
		const list: MapEdge[] = [
			{ from: 'a', to: 'b', type: 'confusable' },
			{ from: 'c', to: 'a', type: 'confusable' },
			{ from: 'a', to: 'd', type: 'requires' }
		];
		expect(mixedUpWith(list, 'a')).toEqual(['b', 'c']);
		expect(mixedUpWith(list, 'd')).toEqual([]);
	});

	it('wraps a name in two lines at most and marks what it cut', () => {
		expect(wrapLabel('Limits')).toEqual(['Limits']);
		expect(wrapLabel('Chain rule for compositions')).toEqual(['Chain rule for', 'compositions']);
		const long = wrapLabel('Implicit differentiation of multivariable composite functions');
		expect(long).toHaveLength(2);
		expect(long[1].endsWith('…')).toBe(true);
		expect(wrapLabel('Supercalifragilisticexpialidocious')[0].length).toBeLessThanOrEqual(22);
	});
});
