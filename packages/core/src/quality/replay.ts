import type { PolicyParams } from '../policy';
import { contextFor, courseGraph, type CourseSnapshot } from '../recompute';
import { dayDistance } from '../schedule/time';
import {
	compareAttempts,
	countsAsCheck,
	effectiveStatuses,
	emptyFold,
	foldAttempt,
	prerequisiteStatuses,
	type LogAttempt,
	type SkillFold
} from '../status';

/** How the diagnosis met a skill: probed and right, probed and wrong (or skipped), or not probed. */
export type DiagnosisGroup = 'probed_known' | 'probed_unknown' | 'not_probed';

/** One skill of one learner that became `mastered`, and what the learner did on it afterwards. */
export interface MasteryEpisode {
	skillId: string;
	/** Counted checks on the skill up to and including the one that made it mastered. */
	pace: number;
	/** Null when the learner never took the diagnosis of the course. */
	diagnosis: DiagnosisGroup | null;
	/**
	 * Counted checks after mastery that were delayed (at least one calendar day after the previous
	 * attempt on the skill) and on a variant the learner had not attempted before; hits are correct.
	 */
	later: { answers: number; hits: number };
}

/** One answered task on a skill: the n-th opportunity of the learner on it, and whether it was an error. */
export interface Opportunity {
	skillId: string;
	/** 1 for the learner's first practice, check or mock task on the skill. */
	opportunity: number;
	error: boolean;
}

/** A counted check on a skill that requires another, with the state of the prerequisite at that moment. */
export interface PrerequisiteObservation {
	/** The prerequisite. */
	from: string;
	/** The skill that requires it, which was checked. */
	to: string;
	/** The prerequisite was provisional (also by inference), consolidating or mastered. */
	prerequisiteKnown: boolean;
	failed: boolean;
}

/** What the validity reports need of one learner's log. Never shown as it is. */
export interface LearnerTrace {
	episodes: MasteryEpisode[];
	opportunities: Opportunity[];
	prerequisites: PrerequisiteObservation[];
}

const conclusive = (a: LogAttempt) =>
	a.outcome === 'correct' || a.outcome === 'incorrect' || a.outcome === 'partial';

/** Modes whose tasks are opportunities on a learning curve; diagnosis and introduction are not. */
const curveModes = new Set<LogAttempt['mode']>(['practice', 'check', 'mock']);

/**
 * Replays one learner's log of a course under the course's policy with the same fold as the
 * status derivation, and notes what the reports measure: when a skill was first declared
 * mastered and how the learner did on new variants after a delay from then on, every task as an
 * opportunity on the skill's learning curve, and for every counted check on a skill that requires
 * others whether each prerequisite was known at that moment (inference included).
 *
 * An error on the curve is an answer that was not correct, or one that took more help than the
 * entry gate allows (the solution revealed, or a hint above the policy's rung).
 */
export function replayLearner(
	log: readonly LogAttempt[],
	course: CourseSnapshot,
	policy: PolicyParams
): LearnerTrace {
	const graph = courseGraph(course);
	const known = new Set(graph.skills);
	const folds = new Map<string, SkillFold>();
	const checks = new Map<string, number>();
	const opportunities = new Map<string, number>();
	const lastDay = new Map<string, string>();
	const seenItems = new Set<string>();
	const probes = new Map<string, DiagnosisGroup>();
	const episodes = new Map<string, MasteryEpisode>();
	const trace: LearnerTrace = { episodes: [], opportunities: [], prerequisites: [] };
	let diagnosed = false;

	for (const a of [...log].sort(compareAttempts)) {
		if (a.outcome === 'pending' || !known.has(a.skillId)) continue;
		const context = contextFor(course, a.skillId);
		const counted = countsAsCheck(a, policy, context);

		if (a.mode === 'diagnose') {
			diagnosed = true;
			if (conclusive(a) && !probes.has(a.skillId)) {
				probes.set(a.skillId, a.outcome === 'correct' ? 'probed_known' : 'probed_unknown');
			}
		}

		if (counted) {
			const prerequisites = graph.prerequisites.get(a.skillId) ?? [];
			if (prerequisites.length > 0) {
				const effective = effectiveStatuses(folds, graph, policy);
				for (const from of prerequisites) {
					const status = effective.get(from)?.status ?? 'unseen';
					trace.prerequisites.push({
						from,
						to: a.skillId,
						prerequisiteKnown: prerequisiteStatuses.includes(status),
						failed: a.outcome !== 'correct'
					});
				}
			}
			const episode = episodes.get(a.skillId);
			const previous = lastDay.get(a.skillId);
			if (
				episode &&
				previous !== undefined &&
				dayDistance(previous, a.localDay) >= 1 &&
				!seenItems.has(a.itemId)
			) {
				episode.later.answers += 1;
				if (a.outcome === 'correct') episode.later.hits += 1;
			}
			checks.set(a.skillId, (checks.get(a.skillId) ?? 0) + 1);
		}

		if (curveModes.has(a.mode) && conclusive(a)) {
			const n = (opportunities.get(a.skillId) ?? 0) + 1;
			opportunities.set(a.skillId, n);
			trace.opportunities.push({
				skillId: a.skillId,
				opportunity: n,
				error: a.outcome !== 'correct' || a.revealed || a.hintRung > policy.entry_gate.max_hint_rung
			});
		}

		const before = folds.get(a.skillId) ?? emptyFold();
		const after = foldAttempt(before, a, policy, context).fold;
		folds.set(a.skillId, after);
		if (before.status !== 'mastered' && after.status === 'mastered' && !episodes.has(a.skillId)) {
			const episode: MasteryEpisode = {
				skillId: a.skillId,
				pace: checks.get(a.skillId) ?? 0,
				diagnosis: diagnosed ? (probes.get(a.skillId) ?? 'not_probed') : null,
				later: { answers: 0, hits: 0 }
			};
			episodes.set(a.skillId, episode);
			trace.episodes.push(episode);
		}
		lastDay.set(a.skillId, a.localDay);
		seenItems.add(a.itemId);
	}
	return trace;
}
