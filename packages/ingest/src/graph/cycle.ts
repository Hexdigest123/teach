import type { Graph, GraphEdge } from './types';

/** The `requires` edges as a map from a skill to the skills it is needed by. */
function adjacency(edges: readonly GraphEdge[]): Map<string, string[]> {
	const next = new Map<string, string[]>();
	for (const edge of edges) {
		if (edge.type !== 'requires') continue;
		const list = next.get(edge.from);
		if (list) list.push(edge.to);
		else next.set(edge.from, [edge.to]);
	}
	return next;
}

/**
 * A path from `start` to `goal` along `requires` edges, as the ids along it, or undefined.
 * Iterative, so that a long chain cannot exhaust the stack.
 */
function pathBetween(
	next: Map<string, string[]>,
	start: string,
	goal: string
): string[] | undefined {
	const parent = new Map<string, string>();
	const seen = new Set<string>([start]);
	const stack = [start];
	while (stack.length > 0) {
		const node = stack.pop()!;
		if (node === goal) {
			const path = [node];
			let at = node;
			while (at !== start) {
				at = parent.get(at)!;
				path.push(at);
			}
			return path.reverse();
		}
		for (const to of next.get(node) ?? []) {
			if (seen.has(to)) continue;
			seen.add(to);
			parent.set(to, node);
			stack.push(to);
		}
	}
	return undefined;
}

/**
 * The cycle that adding a `requires` edge from `from` to `to` would close, as the skill ids
 * along it with the first repeated at the end, or undefined when the edge is safe. A
 * self-edge is a cycle of length one.
 */
export function cycleThrough(
	edges: readonly GraphEdge[],
	from: string,
	to: string
): string[] | undefined {
	if (from === to) return [from, from];
	const path = pathBetween(adjacency(edges), to, from);
	return path ? [from, ...path] : undefined;
}

/** A cycle among the `requires` edges, or undefined. */
export function findCycle(graph: Pick<Graph, 'edges'>): string[] | undefined {
	const next = adjacency(graph.edges);
	const state = new Map<string, 1 | 2>();
	for (const start of next.keys()) {
		if (state.has(start)) continue;
		const stack: { node: string; index: number }[] = [{ node: start, index: 0 }];
		const trail: string[] = [start];
		state.set(start, 1);
		while (stack.length > 0) {
			const top = stack[stack.length - 1]!;
			const targets = next.get(top.node) ?? [];
			if (top.index >= targets.length) {
				state.set(top.node, 2);
				stack.pop();
				trail.pop();
				continue;
			}
			const to = targets[top.index++]!;
			const seen = state.get(to);
			if (seen === 1) return [...trail.slice(trail.indexOf(to)), to];
			if (seen === undefined) {
				state.set(to, 1);
				stack.push({ node: to, index: 0 });
				trail.push(to);
			}
		}
	}
	return undefined;
}

export function isAcyclic(graph: Pick<Graph, 'edges'>): boolean {
	return findCycle(graph) === undefined;
}
