import type { PolicyParams } from '../policy';
import { prerequisiteStatuses, type ExpertiseLevel, type LearnerStatus } from './types';
import type { SkillFold } from './fold';

/** A `requires` edge: `from` must be known before `to` is introduced. */
export interface RequiresEdge {
	from: string;
	to: string;
}

export interface SkillGraph {
	skills: readonly string[];
	/** Skill to the skills it requires. */
	prerequisites: ReadonlyMap<string, readonly string[]>;
	/** Skill to the skills that require it. */
	dependants: ReadonlyMap<string, readonly string[]>;
}

/** Builds the graph. Edges that name a skill outside `skills` are dropped. */
export function makeGraph(skills: readonly string[], edges: readonly RequiresEdge[]): SkillGraph {
	const known = new Set(skills);
	const prerequisites = new Map<string, string[]>(skills.map((id) => [id, []]));
	const dependants = new Map<string, string[]>(skills.map((id) => [id, []]));
	for (const { from, to } of edges) {
		if (!known.has(from) || !known.has(to) || from === to) continue;
		const needs = prerequisites.get(to)!;
		if (!needs.includes(from)) {
			needs.push(from);
			dependants.get(from)!.push(to);
		}
	}
	return { skills, prerequisites, dependants };
}

/** Every skill reachable through `step`, not including the start. */
function closure(start: string, step: ReadonlyMap<string, readonly string[]>): Set<string> {
	const seen = new Set<string>();
	const stack = [...(step.get(start) ?? [])];
	while (stack.length > 0) {
		const id = stack.pop()!;
		if (seen.has(id)) continue;
		seen.add(id);
		stack.push(...(step.get(id) ?? []));
	}
	return seen;
}

export const ancestorsOf = (graph: SkillGraph, id: string) => closure(id, graph.prerequisites);

/** The length of the longest chain of prerequisites below the skill; 0 for a root. */
export function depths(graph: SkillGraph): Map<string, number> {
	const result = new Map<string, number>();
	const visiting = new Set<string>();
	const depthOf = (id: string): number => {
		const known = result.get(id);
		if (known !== undefined) return known;
		// The graph is acyclic by construction; a cycle must not hang the caller.
		if (visiting.has(id)) return 0;
		visiting.add(id);
		let deepest = 0;
		for (const need of graph.prerequisites.get(id) ?? [])
			deepest = Math.max(deepest, depthOf(need) + 1);
		visiting.delete(id);
		result.set(id, deepest);
		return deepest;
	};
	for (const id of graph.skills) depthOf(id);
	return result;
}

export interface EffectiveSkill {
	status: LearnerStatus;
	/** The status comes from a harder skill, not from the skill's own log. */
	inferred: boolean;
}

/**
 * A skill whose own log lets the skills it requires be inferred. Rules 1: provisional,
 * consolidating or mastered. Rules 2: a provisional skill only when it is not fragile (correct but
 * not confident has no effect on neighbours, docs/03), and consolidating or mastered.
 */
export function supportsInference(
	fold: Pick<SkillFold, 'status' | 'fragile'> | undefined,
	policy: Pick<PolicyParams, 'status'>
): boolean {
	const status = fold?.status ?? 'unseen';
	if (!prerequisiteStatuses.includes(status)) return false;
	return policy.status.rules === 1 || status !== 'provisional' || !fold!.fragile;
}

/**
 * The status of every skill including inference: an untested skill (no attempt at all) that a
 * skill supporting inference (`supportsInference`) requires, directly or through other skills, is
 * `provisional`. A confirmation check that fails puts the harder skill back to `unseen` in its
 * own fold, so the inference disappears with no extra rule.
 */
export function effectiveStatuses(
	folds: ReadonlyMap<string, SkillFold>,
	graph: SkillGraph,
	policy: Pick<PolicyParams, 'status'>
): Map<string, EffectiveSkill> {
	const result = new Map<string, EffectiveSkill>();
	const supported = new Set<string>();
	for (const id of graph.skills) {
		if (supportsInference(folds.get(id), policy)) {
			for (const ancestor of ancestorsOf(graph, id)) supported.add(ancestor);
		}
	}
	for (const id of graph.skills) {
		const fold = folds.get(id);
		const status = fold?.status ?? 'unseen';
		const untested = (fold?.attempts ?? 0) === 0;
		if (status === 'unseen' && untested && supported.has(id)) {
			result.set(id, { status: 'provisional', inferred: true });
		} else {
			result.set(id, { status, inferred: false });
		}
	}
	return result;
}

/** True when every skill the skill requires is at least provisional. */
export function prerequisitesMet(
	graph: SkillGraph,
	statuses: ReadonlyMap<string, EffectiveSkill>,
	id: string
): boolean {
	return (graph.prerequisites.get(id) ?? []).every((need) =>
		prerequisiteStatuses.includes(statuses.get(need)?.status ?? 'unseen')
	);
}

/**
 * The prerequisite gate: an unseen skill can be introduced when its prerequisites are met. A
 * learner's override for a single skill lifts the gate; the caller logs the override.
 */
export function canIntroduce(
	graph: SkillGraph,
	statuses: ReadonlyMap<string, EffectiveSkill>,
	id: string,
	overrides: ReadonlySet<string> = new Set()
): boolean {
	if ((statuses.get(id)?.status ?? 'unseen') !== 'unseen') return false;
	return overrides.has(id) || prerequisitesMet(graph, statuses, id);
}

/**
 * The introduction format. Novice: the skill is not known and its prerequisites are not all
 * known, or it has none. Intermediate: prerequisites known, skill not. Advanced: the skill is at
 * least provisional. Hint-free practice results in a row move it (`policy.expertise`), as far as
 * the fold records; the fold keeps the shift within `expertise.max_level_shift`.
 */
export function expertiseOf(
	graph: SkillGraph,
	statuses: ReadonlyMap<string, EffectiveSkill>,
	id: string,
	fold: Pick<SkillFold, 'levelShift'> | undefined
): ExpertiseLevel {
	const status = statuses.get(id)?.status ?? 'unseen';
	let base: number;
	if (prerequisiteStatuses.includes(status)) base = 2;
	else {
		const needs = graph.prerequisites.get(id) ?? [];
		base = needs.length > 0 && prerequisitesMet(graph, statuses, id) ? 1 : 0;
	}
	const shift = fold?.levelShift ?? 0;
	const level = Math.max(0, Math.min(2, base + shift));
	return (['novice', 'intermediate', 'advanced'] as const)[level]!;
}
