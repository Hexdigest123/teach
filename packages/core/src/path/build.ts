import type { PathNode, PathNodeState, PathUnit, PathUnitState } from './types';

/** A unit as stored or derived: what `buildPath` turns into a unit of the path. */
export interface PathUnitInput {
	id: string;
	position: number;
	title: string;
	summary: string | null;
	/** In path order. */
	skillIds: readonly string[];
}

export interface PathInput {
	/** In path order. */
	units: readonly PathUnitInput[];
	/** The keys of the nodes the learner has passed. */
	passes: ReadonlySet<string>;
	/**
	 * The keys of the lesson nodes (intro, practice, check, review) whose lesson would serve at
	 * least one task now, as the lessons choose them; the others are in preparation. A chest has no
	 * tasks: it is in preparation when every other node of its unit is.
	 */
	readyNodes: ReadonlySet<string>;
}

export const skillNodeKey = (
	skillId: string,
	step: 'intro' | 'practice-1' | 'practice-2' | 'check'
): string => `skill:${skillId}:${step}`;

export const unitNodeKey = (unitId: string, kind: 'chest' | 'review'): string =>
	`unit:${unitId}:${kind}`;

/** The index of the skill whose check the chest follows: the middle one, the earlier of two. */
export const chestAfter = (skillCount: number): number => Math.floor((skillCount - 1) / 2);

type Draft = Omit<PathNode, 'state'> & { state: PathNodeState | null };

/** The nodes of a unit in order, with `done` and `preparing` set and the rest still open. */
function unitNodes(unit: PathUnitInput, input: PathInput): Draft[] {
	const nodes: Draft[] = [];
	const add = (
		key: string,
		kind: PathNode['kind'],
		skillId: string | null,
		lesson: number | null
	) => {
		const state = input.passes.has(key) ? 'done' : input.readyNodes.has(key) ? null : 'preparing';
		nodes.push({ key, kind, unitId: unit.id, skillId, lesson, state });
	};
	const middle = chestAfter(unit.skillIds.length);
	unit.skillIds.forEach((skillId, index) => {
		add(skillNodeKey(skillId, 'intro'), 'intro', skillId, null);
		add(skillNodeKey(skillId, 'practice-1'), 'practice', skillId, 1);
		add(skillNodeKey(skillId, 'practice-2'), 'practice', skillId, 2);
		add(skillNodeKey(skillId, 'check'), 'check', skillId, null);
		if (index === middle) add(unitNodeKey(unit.id, 'chest'), 'chest', null, null);
	});
	add(unitNodeKey(unit.id, 'review'), 'review', null, null);
	// A chest serves no task: it waits only while every lesson of its unit does.
	const chest = nodes.find((node) => node.kind === 'chest');
	if (chest !== undefined && chest.state !== 'done') {
		const lessons = nodes.filter((node) => node !== chest);
		chest.state = lessons.every((node) => node.state === 'preparing') ? 'preparing' : null;
	}
	return nodes;
}

/** Current if it holds the current node, locked if it holds a locked one or nothing can be done yet, else done. */
function unitState(nodes: readonly PathNode[]): PathUnitState {
	if (nodes.some((node) => node.state === 'current')) return 'current';
	if (nodes.some((node) => node.state === 'locked')) return 'locked';
	return nodes.some((node) => node.state === 'done') ? 'done' : 'locked';
}

/**
 * The path of a learner. Per unit, for each skill in order: intro, practice 1, practice 2, check;
 * a chest after the check of the middle skill; a review closes the unit. A passed node is done. A
 * lesson node whose lesson has no task to serve (not in `readyNodes`) is in preparation, and so is
 * the chest of a unit whose lesson nodes all are; such nodes do not block. The current node is the
 * first that is neither, and every open node after it is locked. A locked unit with something to
 * learn offers a test-out.
 */
export function buildPath(input: PathInput): PathUnit[] {
	const drafts = [...input.units]
		.sort((a, b) => a.position - b.position)
		.map((unit) => ({ unit, nodes: unitNodes(unit, input) }));
	let found = false;
	for (const { nodes } of drafts) {
		for (const node of nodes) {
			if (node.state !== null) continue;
			node.state = found ? 'locked' : 'current';
			found = true;
		}
	}
	return drafts.map(({ unit, nodes: draft }) => {
		const nodes = draft as PathNode[];
		const state = unitState(nodes);
		return {
			id: unit.id,
			position: unit.position,
			title: unit.title,
			summary: unit.summary,
			skillIds: [...unit.skillIds],
			state,
			nodes,
			testOut: state === 'locked' && nodes.some((node) => node.state !== 'preparing')
		};
	});
}

/** The position in `path` of the unit with the current node, or -1. */
const currentIndex = (path: readonly PathUnit[]) =>
	path.findIndex((unit) => unit.state === 'current');

/**
 * The nodes a passed test-out for the unit records: those of every unit from the current one up
 * to the one before the target that are neither done nor in preparation (a node without a task
 * was not asked about; it stays open and, as ever, does not block). Empty when there is no current
 * unit or the target does not come after it.
 */
export function testOutNodes(path: readonly PathUnit[], unitId: string): string[] {
	const target = path.findIndex((unit) => unit.id === unitId);
	const current = currentIndex(path);
	if (target < 0 || current < 0 || target <= current) return [];
	return path
		.slice(current, target)
		.flatMap((unit) =>
			unit.nodes
				.filter((node) => node.state !== 'done' && node.state !== 'preparing')
				.map((node) => node.key)
		);
}

/**
 * The skills a test-out for the unit asks about: those of every unit from the current one up to
 * the one before the target. Empty when there is no current unit or the target does not come
 * after it.
 */
export function testOutSkills(path: readonly PathUnit[], unitId: string): string[] {
	const target = path.findIndex((unit) => unit.id === unitId);
	const current = currentIndex(path);
	if (target < 0 || current < 0 || target <= current) return [];
	return path.slice(current, target).flatMap((unit) => unit.skillIds);
}
