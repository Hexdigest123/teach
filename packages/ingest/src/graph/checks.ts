import { findCycle } from './cycle';
import type { Graph } from './types';

export type FindingCode =
	| 'cycle'
	| 'no_source'
	| 'too_broad'
	| 'untestable'
	| 'too_few_skills'
	| 'too_many_skills'
	| 'duplicate_name'
	| 'isolated';

export interface Finding {
	code: FindingCode;
	/** An error stops the draft from going to review; a warning is shown there. */
	severity: 'error' | 'warning';
	skillIds: string[];
	message: string;
}

export interface CheckReport {
	/** No error among the findings. */
	ok: boolean;
	findings: Finding[];
	skillCount: number;
	/** Set when the number of skills is outside the range: the consolidation pass is run again with this. */
	granularity: 'coarser' | 'finer' | null;
}

export interface CheckOptions {
	/** The allowed number of skills; by default derived from the number of chunks. */
	skillRange?: { min: number; max: number };
	chunkCount?: number;
	/** Per skill, how many source tasks fall to it by the first rough assignment, with the total. */
	taskCoverage?: { totalTasks: number; perSkill: ReadonlyMap<string, number> };
	/** A skill that takes more than this share of all tasks is too broad. */
	maxTaskShare?: number;
}

export const defaultMaxTaskShare = 0.5;

/** A sane number of skills for the amount of material: about one per two to eight passages. */
export function skillRangeFor(chunkCount: number): { min: number; max: number } {
	return {
		min: Math.max(2, Math.floor(chunkCount / 8)),
		max: Math.max(8, Math.ceil(chunkCount / 1.5))
	};
}

/**
 * The structural checks that run before a draft graph goes to review (docs 06, stage 5):
 * the `requires` edges are acyclic, every skill points to a source chunk, none is so broad
 * that it takes most of the tasks or so narrow that no single task could test it, and the
 * number of skills is within a sane range for the amount of material.
 */
export function checkGraph(graph: Graph, options: CheckOptions = {}): CheckReport {
	const findings: Finding[] = [];
	const live = graph.skills.filter((skill) => skill.status !== 'retired');

	const cycle = findCycle(graph);
	if (cycle)
		findings.push({
			code: 'cycle',
			severity: 'error',
			skillIds: [...new Set(cycle)],
			message: 'Skills require each other in a circle'
		});

	for (const skill of live) {
		if (skill.chunkIds.length === 0)
			findings.push({
				code: 'no_source',
				severity: 'error',
				skillIds: [skill.id],
				message: `${skill.name} points to no passage of the sources`
			});
	}

	const names = new Map<string, string[]>();
	for (const skill of live) {
		const key = skill.name.trim().toLocaleLowerCase('de');
		names.set(key, [...(names.get(key) ?? []), skill.id]);
	}
	for (const ids of names.values()) {
		if (ids.length > 1)
			findings.push({
				code: 'duplicate_name',
				severity: 'error',
				skillIds: ids,
				message: 'Two skills have the same name'
			});
	}

	const coverage = options.taskCoverage;
	if (coverage && coverage.totalTasks > 0) {
		const limit = options.maxTaskShare ?? defaultMaxTaskShare;
		for (const skill of live) {
			const count = coverage.perSkill.get(skill.id) ?? 0;
			if (count / coverage.totalTasks > limit)
				findings.push({
					code: 'too_broad',
					severity: 'error',
					skillIds: [skill.id],
					message: `${skill.name} covers more than ${Math.round(limit * 100)} percent of all tasks`
				});
			else if (count === 0)
				findings.push({
					code: 'untestable',
					severity: 'warning',
					skillIds: [skill.id],
					message: `No task in the sources tests ${skill.name}`
				});
		}
	}

	const linked = new Set(graph.edges.flatMap((edge) => [edge.from, edge.to]));
	if (live.length > 3) {
		for (const skill of live) {
			if (!linked.has(skill.id))
				findings.push({
					code: 'isolated',
					severity: 'warning',
					skillIds: [skill.id],
					message: `${skill.name} has no edge to another skill`
				});
		}
	}

	const range =
		options.skillRange ??
		(options.chunkCount === undefined ? undefined : skillRangeFor(options.chunkCount));
	let granularity: CheckReport['granularity'] = null;
	if (range) {
		if (live.length < range.min) {
			granularity = 'finer';
			findings.push({
				code: 'too_few_skills',
				severity: 'error',
				skillIds: [],
				message: `${live.length} skills for this material; at least ${range.min} are expected`
			});
		} else if (live.length > range.max) {
			granularity = 'coarser';
			findings.push({
				code: 'too_many_skills',
				severity: 'error',
				skillIds: [],
				message: `${live.length} skills for this material; at most ${range.max} are expected`
			});
		}
	}

	return {
		ok: !findings.some((finding) => finding.severity === 'error'),
		findings,
		skillCount: live.length,
		granularity
	};
}
