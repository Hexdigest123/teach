import { describe, expect, it } from 'vitest';
import { layers, layoutGraph, neighbour, type MapEdge, type MapSkill } from './graph-layout.ts';

const skill = (id: string): MapSkill => ({ id, name: id.toUpperCase(), status: 'draft' });
const requires = (from: string, to: string): MapEdge => ({ from, to, type: 'requires' });

describe('the layout of the skill map', () => {
	const skills = ['a', 'b', 'c', 'd', 'e'].map(skill);
	const edges: MapEdge[] = [
		requires('a', 'b'),
		requires('b', 'c'),
		requires('a', 'c'),
		requires('a', 'd'),
		{ from: 'd', to: 'e', type: 'confusable' }
	];

	it('puts a skill one column after the last one it requires', () => {
		const layer = layers(skills, edges);
		expect([...layer.entries()]).toEqual([
			['a', 0],
			['b', 1],
			['c', 2],
			['d', 1],
			['e', 0]
		]);
	});

	it('gives every skill one place and every edge a path, the same way twice', () => {
		const one = layoutGraph(skills, edges);
		expect(layoutGraph(skills, edges)).toEqual(one);
		expect(new Set(one.nodes.map((n) => `${n.x}:${n.y}`)).size).toBe(skills.length);
		expect(one.edges).toHaveLength(edges.length);
		expect(one.edges.every((edge) => edge.path.startsWith('M '))).toBe(true);
		for (const node of one.nodes) {
			expect(node.x + one.nodeWidth).toBeLessThanOrEqual(one.width);
			expect(node.y + one.nodeHeight).toBeLessThanOrEqual(one.height);
		}
	});

	it('does not hang on a cycle that was stored by mistake', () => {
		const loop = layoutGraph([skill('x'), skill('y')], [requires('x', 'y'), requires('y', 'x')]);
		expect(loop.nodes).toHaveLength(2);
	});

	it('moves with the arrow keys along edges and within a column', () => {
		const layout = layoutGraph(skills, edges);
		expect(neighbour(layout, 'a', 'ArrowRight')).toMatch(/^[bd]$/);
		expect(neighbour(layout, 'c', 'ArrowLeft')).toMatch(/^[ab]$/);
		expect(neighbour(layout, 'a', 'ArrowLeft')).toBe('a');
		const column = layout.nodes.filter((n) => n.layer === 0).sort((p, q) => p.index - q.index);
		expect(neighbour(layout, column[0].id, 'ArrowDown')).toBe(column[1].id);
		expect(neighbour(layout, column[0].id, 'ArrowUp')).toBe(column[0].id);
	});

	it('draws an empty graph without failing', () => {
		const empty = layoutGraph([], []);
		expect(empty.nodes).toEqual([]);
		expect(empty.width).toBeGreaterThan(0);
	});
});
