import {
	dayDistance,
	dayInZone,
	depths,
	makeGraph,
	prerequisiteStatuses,
	type LearnerStatus,
	type OutcomeSource,
	type RequiresEdge,
	type SkillFold,
	type SkillKind
} from '@teach/core';

/** What the screens show of one skill for one learner. Plain data; the status is the derived one. */
export interface SkillView {
	id: string;
	slug: string;
	name: string;
	kind: SkillKind;
	examWeight: number;
	status: LearnerStatus;
	fragile: boolean;
	/** The status comes from a harder skill, not from the skill's own checks. */
	inferred: boolean;
	/** No deterministic checker: the verdicts of this skill rest on the AI and the learner. */
	selfAssessed: boolean;
	/** The layer of the prerequisite graph, from 1. */
	stage: number;
	/** ISO time of the next planned check; null when none is planned. */
	dueAt: string | null;
	/** Whole days until a consolidating or mastered skill returns; 0 is today or overdue. */
	returnsInDays: number | null;
	/** How far the wait since the last check has run, 0 to 1; for the ring of the node. */
	returnProgress: number | null;
	/** The prerequisites that stand in the way of introducing an unseen skill. */
	needs: { id: string; name: string }[];
	/** Who decided the checks of this skill, as far as it has any. */
	sources: OutcomeSource[];
	attempts: number;
}

export interface SkillSource {
	id: string;
	slug: string;
	name: string;
	kind: SkillKind;
	examWeight: number;
	selfAssessed: boolean;
}

export interface StoredState {
	status: LearnerStatus;
	fragile: boolean;
	dueAt: Date | null;
	lastReviewAt?: Date | null;
	counters: Pick<SkillFold, 'attempts'>;
}

export interface AssembleInput {
	skills: readonly SkillSource[];
	states: ReadonlyMap<string, StoredState>;
	edges: readonly RequiresEdge[];
	/** The outcome sources of the counted attempts, by skill. */
	sources: ReadonlyMap<string, ReadonlySet<OutcomeSource>>;
	now: Date;
	timeZone: string;
}

/** The skills with their stage, their status from the derived state, and what stands in the way. */
export function assembleSkills(input: AssembleInput): SkillView[] {
	const ids = input.skills.map((skill) => skill.id);
	const graph = makeGraph(ids, input.edges);
	const layer = depths(graph);
	const names = new Map(input.skills.map((skill) => [skill.id, skill.name]));
	const today = dayInZone(input.now, input.timeZone);

	const statusOf = (id: string): LearnerStatus => input.states.get(id)?.status ?? 'unseen';

	return input.skills.map((skill) => {
		const state = input.states.get(skill.id);
		const status = statusOf(skill.id);
		const attempts = state?.counters.attempts ?? 0;
		const dueAt = state?.dueAt ?? null;
		const returns =
			(status === 'consolidating' || status === 'mastered') && dueAt !== null
				? Math.max(0, dayDistance(today, dayInZone(dueAt, input.timeZone)))
				: null;
		const last = state?.lastReviewAt ?? null;
		const progress =
			returns !== null && dueAt !== null && last !== null && dueAt > last
				? Math.min(
						1,
						Math.max(0, (input.now.getTime() - last.getTime()) / (dueAt.getTime() - last.getTime()))
					)
				: null;
		const needs =
			status === 'unseen'
				? (graph.prerequisites.get(skill.id) ?? [])
						.filter((need) => !prerequisiteStatuses.includes(statusOf(need)))
						.map((need) => ({ id: need, name: names.get(need) ?? '' }))
				: [];
		return {
			id: skill.id,
			slug: skill.slug,
			name: skill.name,
			kind: skill.kind,
			examWeight: skill.examWeight,
			status,
			fragile: state?.fragile ?? false,
			inferred: status === 'provisional' && attempts === 0,
			selfAssessed: skill.selfAssessed,
			stage: (layer.get(skill.id) ?? 0) + 1,
			dueAt: dueAt === null ? null : dueAt.toISOString(),
			returnsInDays: returns,
			returnProgress: progress,
			needs,
			sources: [...(input.sources.get(skill.id) ?? [])].sort(),
			attempts
		};
	});
}

/** The skills grouped in stages, each stage in the order of the course's own list. */
export function groupStages(
	skills: readonly SkillView[]
): { stage: number; skills: SkillView[] }[] {
	const byStage = new Map<number, SkillView[]>();
	for (const skill of skills) {
		const group = byStage.get(skill.stage) ?? [];
		group.push(skill);
		byStage.set(skill.stage, group);
	}
	return [...byStage.entries()]
		.sort(([a], [b]) => a - b)
		.map(([stage, group]) => ({ stage, skills: group }));
}

export const statusCounts = (
	skills: readonly Pick<SkillView, 'status'>[]
): Record<LearnerStatus, number> => {
	const counts: Record<LearnerStatus, number> = {
		unseen: 0,
		provisional: 0,
		learning: 0,
		consolidating: 0,
		mastered: 0
	};
	for (const skill of skills) counts[skill.status] += 1;
	return counts;
};
