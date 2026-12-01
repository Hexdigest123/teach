/**
 * The layered layout of the skill graph for the map: a skill sits in the column after the last
 * skill it requires, and the order inside a column follows the neighbours, so that the lines
 * cross little. Pure, so that the same graph always gives the same picture and a test can read it.
 */

export interface MapSkill {
	id: string;
	name: string;
	status: 'draft' | 'approved' | 'retired';
}

export interface MapEdge {
	from: string;
	to: string;
	type: 'requires' | 'confusable';
}

export interface PlacedNode extends MapSkill {
	x: number;
	y: number;
	layer: number;
	index: number;
}

export interface PlacedEdge extends MapEdge {
	/** An SVG path from the right side of one node to the left side of the other. */
	path: string;
}

export interface MapLayout {
	nodes: PlacedNode[];
	edges: PlacedEdge[];
	width: number;
	height: number;
	nodeWidth: number;
	nodeHeight: number;
}

export const nodeWidth = 232;
export const nodeHeight = 52;
/** About as many characters as a line of a node holds at the size of its label. */
const lineLength = 29;
const columnGap = 72;
const rowGap = 16;
const margin = 12;

/** The column of every skill: the length of the longest chain of `requires` edges that leads to it. */
export function layers(
	skills: readonly MapSkill[],
	edges: readonly MapEdge[]
): Map<string, number> {
	const ids = new Set(skills.map((skill) => skill.id));
	const needs = new Map<string, string[]>();
	for (const edge of edges) {
		if (edge.type !== 'requires' || !ids.has(edge.from) || !ids.has(edge.to)) continue;
		const list = needs.get(edge.to);
		if (list) list.push(edge.from);
		else needs.set(edge.to, [edge.from]);
	}
	const layer = new Map<string, number>();
	const walking = new Set<string>();
	function depth(id: string): number {
		const known = layer.get(id);
		if (known !== undefined) return known;
		// A cycle cannot be stored, but a drawing must not hang on one that was.
		if (walking.has(id)) return 0;
		walking.add(id);
		let deepest = -1;
		for (const before of needs.get(id) ?? []) deepest = Math.max(deepest, depth(before));
		walking.delete(id);
		layer.set(id, deepest + 1);
		return deepest + 1;
	}
	for (const skill of skills) depth(skill.id);
	return layer;
}

export function layoutGraph(skills: readonly MapSkill[], edges: readonly MapEdge[]): MapLayout {
	const layer = layers(skills, edges);
	const columns: MapSkill[][] = [];
	for (const skill of [...skills].sort((a, b) => a.name.localeCompare(b.name))) {
		const at = layer.get(skill.id) ?? 0;
		(columns[at] ??= []).push(skill);
	}
	for (let i = 0; i < columns.length; i += 1) columns[i] ??= [];

	// Two sweeps: each skill moves towards the average place of its neighbours in the column before.
	const position = new Map<string, number>();
	const place = () =>
		columns.forEach((column) => column.forEach((skill, index) => position.set(skill.id, index)));
	place();
	for (let sweep = 0; sweep < 2; sweep += 1) {
		for (let c = 1; c < columns.length; c += 1) {
			const key = (skill: MapSkill) => {
				const near = edges
					.filter((e) => e.type === 'requires' && e.to === skill.id)
					.map((e) => position.get(e.from))
					.filter((p): p is number => p !== undefined);
				return near.length === 0
					? (position.get(skill.id) ?? 0)
					: near.reduce((a, b) => a + b, 0) / near.length;
			};
			columns[c] = [...(columns[c] ?? [])].sort(
				(a, b) => key(a) - key(b) || a.name.localeCompare(b.name)
			);
			place();
		}
	}

	const nodes: PlacedNode[] = columns.flatMap((column, layerIndex) =>
		column.map((skill, index) => ({
			...skill,
			layer: layerIndex,
			index,
			x: margin + layerIndex * (nodeWidth + columnGap),
			y: margin + index * (nodeHeight + rowGap)
		}))
	);
	const byId = new Map(nodes.map((node) => [node.id, node]));
	const placed: PlacedEdge[] = [];
	for (const edge of edges) {
		const a = byId.get(edge.from);
		const b = byId.get(edge.to);
		if (!a || !b) continue;
		// Left to right for a prerequisite; a confusable pair is joined by the shorter way round.
		const [left, right] = a.layer <= b.layer ? [a, b] : [b, a];
		const x1 = left.x + nodeWidth;
		const y1 = left.y + nodeHeight / 2;
		const x2 = right.x;
		const y2 = right.y + nodeHeight / 2;
		const path =
			left.layer === right.layer
				? `M ${left.x + nodeWidth} ${y1} C ${left.x + nodeWidth + 40} ${y1}, ${left.x + nodeWidth + 40} ${y2}, ${right.x + nodeWidth} ${y2}`
				: `M ${x1} ${y1} C ${x1 + columnGap / 2} ${y1}, ${x2 - columnGap / 2} ${y2}, ${x2} ${y2}`;
		placed.push({ ...edge, path });
	}
	const rows = Math.max(1, ...columns.map((column) => column.length));
	return {
		nodes,
		edges: placed,
		width:
			margin * 2 + columns.length * nodeWidth + Math.max(0, columns.length - 1) * columnGap + 48,
		height: margin * 2 + rows * nodeHeight + (rows - 1) * rowGap,
		nodeWidth,
		nodeHeight
	};
}

/**
 * The name of a skill in at most two lines of a node, broken between words. What does not fit
 * ends in an ellipsis; the whole name is in the title of the node.
 */
export function labelLines(name: string, length = lineLength): string[] {
	const lines: string[] = [];
	for (const word of name.trim().split(/\s+/)) {
		const last = lines.at(-1);
		if (last !== undefined && `${last} ${word}`.length <= length)
			lines[lines.length - 1] = `${last} ${word}`;
		else lines.push(word);
	}
	const fit = (text: string) =>
		text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
	// A third line did not fit next to the second, so the rest joined is always too long.
	if (lines.length <= 2) return lines.map(fit);
	return [fit(lines[0]), fit(lines.slice(1).join(' '))];
}

/** The skills joined to one skill by an edge of either kind, and the skill itself. */
export function linkedTo(edges: readonly MapEdge[], id: string): Set<string> {
	const near = new Set([id]);
	for (const edge of edges) {
		if (edge.from === id) near.add(edge.to);
		if (edge.to === id) near.add(edge.from);
	}
	return near;
}

export type MapKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End';

/**
 * Where the arrow keys lead from a node: right to a skill that needs it, left to one it needs
 * (the nearest by row), up and down within the column. Nothing to go to gives the same id.
 */
export function neighbour(layout: MapLayout, id: string, key: MapKey): string {
	const here = layout.nodes.find((node) => node.id === id);
	if (!here) return id;
	const column = layout.nodes.filter((node) => node.layer === here.layer);
	if (key === 'ArrowUp') return column.find((n) => n.index === here.index - 1)?.id ?? id;
	if (key === 'ArrowDown') return column.find((n) => n.index === here.index + 1)?.id ?? id;
	if (key === 'Home') return layout.nodes[0]?.id ?? id;
	if (key === 'End') return layout.nodes.at(-1)?.id ?? id;
	const forward = key === 'ArrowRight';
	const linked = layout.edges
		.filter((edge) => edge.type === 'requires' && (forward ? edge.from === id : edge.to === id))
		.map((edge) => layout.nodes.find((node) => node.id === (forward ? edge.to : edge.from)))
		.filter((node): node is PlacedNode => node !== undefined);
	if (linked.length > 0)
		return linked.sort((a, b) => Math.abs(a.index - here.index) - Math.abs(b.index - here.index))[0]
			.id;
	// No linked skill: the nearest by row in the next column that way.
	const target = here.layer + (forward ? 1 : -1);
	const next = layout.nodes
		.filter((node) => node.layer === target)
		.sort((a, b) => Math.abs(a.index - here.index) - Math.abs(b.index - here.index));
	return next[0]?.id ?? id;
}
