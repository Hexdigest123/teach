import type { SkillKind, TargetLevel } from '@teach/core';

export type SkillStatus = 'draft' | 'approved' | 'retired';
export type EdgeType = 'requires' | 'confusable';

/** A skill as the review works on it. The id is stable; the slug is made once and never changes. */
export interface GraphSkill {
	id: string;
	slug: string;
	name: string;
	descriptionMd: string;
	kind: SkillKind;
	targetLevel: TargetLevel;
	status: SkillStatus;
	/** Source chunks the skill points back to. */
	chunkIds: string[];
}

export interface GraphEdge {
	from: string;
	to: string;
	type: EdgeType;
	rationale: string;
}

/**
 * The draft skill graph of one course. Operations never change a graph in place: they return
 * a new one. `requires` edges point from the skill that is needed to the skill that needs it,
 * as in `from_skill_id` and `to_skill_id` of `skill_edge`.
 */
export interface Graph {
	skills: GraphSkill[];
	edges: GraphEdge[];
}

export type GraphErrorCode =
	| 'unknown_skill'
	| 'self_edge'
	| 'duplicate_edge'
	| 'missing_edge'
	| 'would_create_cycle'
	| 'empty_name'
	| 'name_taken'
	| 'invalid_split'
	| 'nothing_to_merge'
	| 'skill_retired'
	| 'no_source';

export interface GraphError {
	code: GraphErrorCode;
	message: string;
	/** For a cycle: the skill ids along it, first and last equal. */
	cycle?: string[];
}

export type EditResult = { ok: true; graph: Graph } | { ok: false; error: GraphError };
