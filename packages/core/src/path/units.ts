import { depths, makeGraph, type RequiresEdge } from '../status/graph';

/** Who grouped the skills of a course into units: the factory's model, or `deriveUnits`. */
export const unitSources = ['model', 'derived'] as const;
export type UnitSource = (typeof unitSources)[number];

/** What a pass of a path node came from: a lesson, a test-out over earlier units, an opened chest. */
export const pathPassKinds = ['lesson', 'test_out', 'chest'] as const;
export type PathPassKind = (typeof pathPassKinds)[number];

/** The derived units hold up to this many skills. */
export const DERIVED_UNIT_SIZE = 6;
/** A unit the factory proposes holds this many skills, from and to. */
export const UNIT_SIZE = { min: 2, max: 10 } as const;

export interface UnitSkill {
	id: string;
	slug: string;
	/** The order of the skill in the course, when the course has one; ties go by slug. */
	order?: number;
}

export interface DerivedUnit {
	/** The skill whose name titles the unit: its first. */
	titleSkillId: string;
	skillIds: string[];
}

/**
 * The approved skills in the order of the path: by prerequisite depth (a root first), then by
 * course order, then by slug. A skill always comes after every skill it requires, because its
 * depth is greater than theirs.
 */
export function pathOrder(
	skills: readonly UnitSkill[],
	requires: readonly RequiresEdge[]
): UnitSkill[] {
	const depth = depths(
		makeGraph(
			skills.map((skill) => skill.id),
			requires
		)
	);
	return [...skills].sort(
		(a, b) =>
			depth.get(a.id)! - depth.get(b.id)! ||
			(a.order ?? Number.POSITIVE_INFINITY) - (b.order ?? Number.POSITIVE_INFINITY) ||
			(a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0)
	);
}

/**
 * Groups the skills into units of up to `maxSize` skills in path order (`pathOrder`), so that no
 * skill comes before a skill it requires. The units are as even as the count allows (7 skills
 * make 4 and 3, not 6 and 1). Used until the factory has grouped a course, and as its fallback.
 */
export function deriveUnits(
	skills: readonly UnitSkill[],
	requires: readonly RequiresEdge[],
	maxSize: number = DERIVED_UNIT_SIZE
): DerivedUnit[] {
	if (skills.length === 0) return [];
	const size = Math.max(1, Math.floor(maxSize));
	const ordered = pathOrder(skills, requires).map((skill) => skill.id);
	const count = Math.ceil(ordered.length / size);
	const base = Math.floor(ordered.length / count);
	const larger = ordered.length % count;
	const units: DerivedUnit[] = [];
	let start = 0;
	for (let index = 0; index < count; index++) {
		const end = start + base + (index < larger ? 1 : 0);
		const skillIds = ordered.slice(start, end);
		units.push({ titleSkillId: skillIds[0]!, skillIds });
		start = end;
	}
	return units;
}

/**
 * The id of a unit that `deriveUnits` made and nobody stored (the path derives units until the
 * factory has grouped the course): stable while its first skill is.
 */
export const derivedUnitId = (firstSkillId: string): string => `derived-${firstSkillId}`;

/**
 * Which earlier unit each unit of a new grouping continues, so that a regrouped course keeps its
 * unit ids (and with them the chests and reviews learners have passed). Every pair of a new and
 * an earlier unit that share skills is a candidate; the pairs are taken by the most shared skills
 * first, ties by the position of the new unit, then of the earlier one. Each earlier unit is taken
 * at most once, and a new unit that shares no skill with a free one continues none (null).
 */
export function matchUnits(
	previous: readonly { id: string; skillIds: readonly string[] }[],
	next: readonly { skillIds: readonly string[] }[]
): (string | null)[] {
	const pairs: { next: number; previous: number; shared: number }[] = [];
	next.forEach((unit, nextIndex) => {
		const own = new Set(unit.skillIds);
		previous.forEach((old, previousIndex) => {
			const shared = old.skillIds.filter((id) => own.has(id)).length;
			if (shared > 0) pairs.push({ next: nextIndex, previous: previousIndex, shared });
		});
	});
	pairs.sort((a, b) => b.shared - a.shared || a.next - b.next || a.previous - b.previous);
	const result: (string | null)[] = next.map(() => null);
	const taken = new Set<number>();
	for (const pair of pairs) {
		if (result[pair.next] !== null || taken.has(pair.previous)) continue;
		result[pair.next] = previous[pair.previous]!.id;
		taken.add(pair.previous);
	}
	return result;
}

export type UnitErrorCode = 'unknown' | 'duplicate' | 'missing' | 'order' | 'size';

export interface UnitError {
	code: UnitErrorCode;
	/** The index of the unit in the list, from 0, when the error belongs to one. */
	unit: number | null;
	skillId: string | null;
	/** What is wrong, in English, for logs and for asking a model again. */
	message: string;
}

/**
 * What is wrong with a grouping of skills into units, empty when nothing is: every skill appears
 * in exactly one unit and no other id appears; a skill comes after every skill it requires, in an
 * earlier unit or earlier in its own; a unit holds 2 to 10 skills (a course with a single skill
 * may have a unit of one).
 */
export function validateUnits(
	units: readonly { skillIds: readonly string[] }[],
	skills: readonly { id: string }[],
	requires: readonly RequiresEdge[]
): UnitError[] {
	const errors: UnitError[] = [];
	const known = new Set(skills.map((skill) => skill.id));
	/** Skill to [unit, position in the unit] where it first appears. */
	const place = new Map<string, [number, number]>();
	units.forEach((unit, index) => {
		const size = unit.skillIds.length;
		const tooSmall = size < UNIT_SIZE.min && !(known.size === 1 && size === 1);
		if (tooSmall || size > UNIT_SIZE.max) {
			errors.push({
				code: 'size',
				unit: index,
				skillId: null,
				message: `unit ${index + 1} has ${size} skills; a unit has ${UNIT_SIZE.min} to ${UNIT_SIZE.max}`
			});
		}
		unit.skillIds.forEach((id, position) => {
			if (!known.has(id)) {
				errors.push({
					code: 'unknown',
					unit: index,
					skillId: id,
					message: `unit ${index + 1} names ${id}, which is not an approved skill of the course`
				});
			} else if (place.has(id)) {
				errors.push({
					code: 'duplicate',
					unit: index,
					skillId: id,
					message: `${id} is in more than one place (unit ${place.get(id)![0] + 1} and unit ${index + 1})`
				});
			} else {
				place.set(id, [index, position]);
			}
		});
	});
	for (const id of known) {
		if (!place.has(id)) {
			errors.push({
				code: 'missing',
				unit: null,
				skillId: id,
				message: `${id} is in no unit`
			});
		}
	}
	const graph = makeGraph([...known], requires);
	for (const [id, needs] of graph.prerequisites) {
		const at = place.get(id);
		if (at === undefined) continue;
		for (const need of needs) {
			const before = place.get(need);
			if (before === undefined) continue;
			if (before[0] > at[0] || (before[0] === at[0] && before[1] > at[1])) {
				errors.push({
					code: 'order',
					unit: at[0],
					skillId: id,
					message: `${id} (unit ${at[0] + 1}) requires ${need}, which comes after it (unit ${before[0] + 1})`
				});
			}
		}
	}
	return errors;
}
