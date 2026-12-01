import { ellipsize } from '#lib/ellipsize.ts';

/**
 * The layout of the skill map: stages as columns from left to right, the skills of a stage as
 * rows, ordered so that edges cross as little as a few sweeps can make them. Pure, so that the
 * map and its keyboard movement are tested without a browser.
 */
export interface MapSkill {
	id: string;
	stage: number;
}

export interface MapEdge {
	from: string;
	to: string;
	type: 'requires' | 'confusable';
}

export interface Placed {
	id: string;
	stage: number;
	row: number;
	x: number;
	y: number;
}

export interface MapLayout {
	nodes: Placed[];
	width: number;
	height: number;
}

export const COLUMN = 168;
export const ROW = 112;
export const MARGIN_X = 64;
export const MARGIN_Y = 52;

const barycentre = (id: string, neighbours: Map<string, string[]>, rows: Map<string, number>) => {
	const known = (neighbours.get(id) ?? [])
		.map((other) => rows.get(other))
		.filter((r) => r !== undefined);
	return known.length === 0 ? null : known.reduce((sum, row) => sum + row, 0) / known.length;
};

export function layoutMap(skills: readonly MapSkill[], edges: readonly MapEdge[]): MapLayout {
	const stages = [...new Set(skills.map((skill) => skill.stage))].sort((a, b) => a - b);
	const columns = stages.map((stage) =>
		skills.filter((skill) => skill.stage === stage).map((s) => s.id)
	);
	const before = new Map<string, string[]>();
	const after = new Map<string, string[]>();
	for (const edge of edges) {
		if (edge.type !== 'requires') continue;
		before.set(edge.to, [...(before.get(edge.to) ?? []), edge.from]);
		after.set(edge.from, [...(after.get(edge.from) ?? []), edge.to]);
	}
	const rows = new Map<string, number>();
	const number = (column: readonly string[]) => column.forEach((id, row) => rows.set(id, row));
	columns.forEach(number);

	// A few sweeps: each column is ordered by the mean row of its neighbours in the column
	// before, then in the column after. Skills without neighbours keep their place.
	const sweep = (column: string[], neighbours: Map<string, string[]>) => {
		const keyed = column.map((id, index) => ({
			id,
			index,
			key: barycentre(id, neighbours, rows) ?? index
		}));
		keyed.sort((a, b) => a.key - b.key || a.index - b.index);
		const sorted = keyed.map((entry) => entry.id);
		column.splice(0, column.length, ...sorted);
		number(column);
	};
	for (let pass = 0; pass < 4; pass += 1) {
		for (let i = 1; i < columns.length; i += 1) sweep(columns[i], before);
		for (let i = columns.length - 2; i >= 0; i -= 1) sweep(columns[i], after);
	}

	const tallest = Math.max(1, ...columns.map((column) => column.length));
	const nodes: Placed[] = [];
	columns.forEach((column, index) => {
		const offset = ((tallest - column.length) * ROW) / 2;
		column.forEach((id, row) =>
			nodes.push({
				id,
				stage: stages[index],
				row,
				x: MARGIN_X + index * COLUMN,
				y: MARGIN_Y + offset + row * ROW
			})
		);
	});
	return {
		nodes,
		width: MARGIN_X * 2 + Math.max(0, columns.length - 1) * COLUMN,
		height: MARGIN_Y * 2 + (tallest - 1) * ROW
	};
}

export type Direction = 'left' | 'right' | 'up' | 'down';

/**
 * The skill to move to from `id` with an arrow key: the nearest one in that direction, within a
 * column for up and down and by the closest row in the next column for left and right.
 */
export function neighbour(layout: MapLayout, id: string, direction: Direction): string | null {
	const here = layout.nodes.find((node) => node.id === id);
	if (here === undefined) return null;
	const candidates = layout.nodes.filter((node) => {
		if (node.id === id) return false;
		if (direction === 'left') return node.x < here.x;
		if (direction === 'right') return node.x > here.x;
		if (direction === 'up') return node.x === here.x && node.y < here.y;
		return node.x === here.x && node.y > here.y;
	});
	if (candidates.length === 0) return null;
	const distance = (node: Placed) =>
		direction === 'left' || direction === 'right'
			? Math.abs(node.x - here.x) * 1000 + Math.abs(node.y - here.y)
			: Math.abs(node.y - here.y);
	return candidates.reduce((best, node) => (distance(node) < distance(best) ? node : best)).id;
}

/** The skills that share a `confusable` edge with `id`. */
export function mixedUpWith(edges: readonly MapEdge[], id: string): string[] {
	return edges
		.filter((edge) => edge.type === 'confusable' && (edge.from === id || edge.to === id))
		.map((edge) => (edge.from === id ? edge.to : edge.from));
}

/** A name cut into at most two lines of about `width` letters, with an ellipsis when it is longer. */
export function wrapLabel(name: string, width = 18): string[] {
	const words = name.trim().split(/\s+/);
	const lines: string[] = [];
	let line = '';
	for (const word of words) {
		const next = line === '' ? word : `${line} ${word}`;
		if (next.length <= width || line === '') line = next;
		else {
			lines.push(line);
			line = word;
		}
	}
	if (line !== '') lines.push(line);
	const shown = lines.slice(0, 2);
	if (lines.length > 2 || shown.some((text) => text.length > width + 4)) {
		const last = shown.length - 1;
		// The rest of the name, cut between words, so that the label is the first words of it. It
		// has the room a long word has, so that a compound noun is shown whole where it can be.
		shown[last] = ellipsize(lines.slice(last).join(' '), width + 4);
	}
	return shown;
}
