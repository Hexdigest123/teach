import {
	buildPath,
	derivedUnitId,
	deriveUnits,
	type PathUnit,
	type PathUnitInput,
	type RequiresEdge,
	validateUnits
} from '@teach/core';
import {
	listActiveItemsWithPurpose,
	listPathPasses,
	listRequiresEdges,
	listSkills,
	listUnits,
	type Db,
	type UnitRow
} from '@teach/db';
import type { PathNodeView, PathView } from '#lib/components/path/types.ts';
import { readyNodeKeys } from '../study/lesson-rules.ts';

export interface PathSkill {
	id: string;
	slug: string;
	name: string;
}

export { derivedUnitId };

/**
 * The units the path walks through. Stored units keep their order and lose the skills that are no
 * longer approved (a unit left empty goes); approved skills in no stored unit, or every approved
 * skill when the course has no units yet, are grouped by `deriveUnits` and come after. When that
 * puts a skill after one it requires (a skill approved later that a stored skill requires), the
 * whole course is derived instead, until the factory groups it again. The sizes of the units are
 * not checked: removed skills may leave a stored unit small. Positions are counted from 1 again.
 */
export function pathUnits(
	stored: readonly Pick<UnitRow, 'id' | 'title' | 'summary' | 'skillIds'>[],
	skills: readonly PathSkill[],
	requires: readonly RequiresEdge[]
): PathUnitInput[] {
	const approved = new Map(skills.map((skill) => [skill.id, skill]));
	const kept = stored
		.map((unit) => ({ ...unit, skillIds: unit.skillIds.filter((id) => approved.has(id)) }))
		.filter((unit) => unit.skillIds.length > 0);
	const placed = new Set(kept.flatMap((unit) => unit.skillIds));
	const rest = skills.filter((skill) => !placed.has(skill.id));
	const derive = (list: readonly PathSkill[]) =>
		deriveUnits(list, requires).map((unit) => ({
			id: derivedUnitId(unit.titleSkillId),
			title: approved.get(unit.titleSkillId)!.name,
			summary: null as string | null,
			skillIds: unit.skillIds
		}));
	let units = [...kept, ...derive(rest)];
	if (
		kept.length > 0 &&
		validateUnits(units, skills, requires).some((error) => error.code !== 'size')
	) {
		units = derive(skills);
	}
	return units.map((unit, index) => ({
		id: unit.id,
		position: index + 1,
		title: unit.title,
		summary: unit.summary,
		skillIds: unit.skillIds
	}));
}

/** The path with a label on every node: the skill's name, or the unit's title for chest and review. */
export function toPathView(
	courseId: string,
	path: readonly PathUnit[],
	skills: readonly PathSkill[]
): PathView {
	const names = new Map(skills.map((skill) => [skill.id, skill.name]));
	let current: string | null = null;
	const units = path.map((unit) => ({
		...unit,
		nodes: unit.nodes.map((node): PathNodeView => {
			if (node.state === 'current') current = node.key;
			const label = node.skillId === null ? unit.title : (names.get(node.skillId) ?? unit.title);
			return { ...node, label };
		})
	}));
	return { courseId, units, current };
}

/**
 * The lesson path of a learner in a course, as it stood at `now`: the units (stored, or derived
 * from the approved skills and their approved `requires` edges until the factory has grouped the
 * course; derived units are not stored), the learner's passes up to `now`, and which lessons can
 * be taken: those whose first round would serve a task, chosen from the course's items as the
 * lessons choose them (`readyNodeKeys`). A course whose skills have no tasks yet has every node in
 * preparation and no current node.
 */
export async function loadPath(
	db: Db,
	userId: string,
	courseId: string,
	now: Date = new Date()
): Promise<PathView> {
	const [approved, requires, stored, passes, items] = await Promise.all([
		listSkills(db, courseId, { status: 'approved' }),
		listRequiresEdges(db, courseId),
		listUnits(db, courseId),
		listPathPasses(db, userId, courseId),
		listActiveItemsWithPurpose(db, courseId)
	]);
	const skills = approved.map(({ id, slug, name }) => ({ id, slug, name }));
	const units = pathUnits(stored, skills, requires);
	const path = buildPath({
		units,
		passes: new Set(passes.filter((pass) => pass.passedAt <= now).map((pass) => pass.nodeKey)),
		readyNodes: readyNodeKeys(units, items)
	});
	return toPathView(courseId, path, skills);
}

/** The node with the key, or undefined when the path has none. */
export function nodeByKey(path: PathView, key: string): PathNodeView | undefined {
	for (const unit of path.units) {
		const node = unit.nodes.find((entry) => entry.key === key);
		if (node !== undefined) return node;
	}
	return undefined;
}
