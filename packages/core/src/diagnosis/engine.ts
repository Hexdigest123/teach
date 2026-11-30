import { ancestorsOf, type SkillGraph } from '../status/graph';
import {
	defaultDiagnosisOptions,
	type DiagnosisOptions,
	type DiagnosisState,
	type DiagnosisSummary,
	type ProbeAnswer,
	type SkillMark,
	type StopReason
} from './types';

const OPEN: SkillMark = { kind: 'open' };

/** Every skill that requires the skill, directly or through others. */
function descendantsOf(graph: SkillGraph, id: string): Set<string> {
	const seen = new Set<string>();
	const stack = [...(graph.dependants.get(id) ?? [])];
	while (stack.length > 0) {
		const next = stack.pop()!;
		if (seen.has(next)) continue;
		seen.add(next);
		stack.push(...(graph.dependants.get(next) ?? []));
	}
	return seen;
}

export const emptyDiagnosis = (graph: SkillGraph): DiagnosisState => ({
	marks: new Map(graph.skills.map((id) => [id, OPEN])),
	asked: []
});

/**
 * Applies one answered probe. Inference follows the table of the learning design:
 *
 * - correct and confident: the skill is known, and every skill it requires is known by inference;
 * - correct, not confident: known and fragile, nothing else;
 * - wrong, not confident, "I don't know": unknown, and every skill that requires it is blocked
 *   (it stays unseen and is not asked);
 * - wrong and confident: the same, and a misconception is suspected.
 *
 * An inference only fills skills nobody has said anything about, so the order of the answers
 * never overwrites evidence, and an answer to a skill replaces what was only concluded about
 * it. A pending or undecided answer settles nothing. A skill answered twice keeps its first
 * result.
 */
export function applyProbe(
	state: DiagnosisState,
	graph: SkillGraph,
	answer: ProbeAnswer,
	options: DiagnosisOptions = defaultDiagnosisOptions
): DiagnosisState {
	if (!state.marks.has(answer.skillId)) return state;
	const marks = new Map(state.marks);
	const asked = state.asked.includes(answer.skillId)
		? state.asked
		: [...state.asked, answer.skillId];
	const own = marks.get(answer.skillId)!;
	// An answer of the learner is evidence; a conclusion drawn from the graph gives way to it.
	const answered = own.kind === 'known' || own.kind === 'unknown';
	if (answered) return { marks, asked };

	if (answer.outcome === 'pending') {
		marks.set(answer.skillId, { kind: 'waiting' });
		return { marks, asked };
	}
	if (answer.outcome === 'inconclusive' && !answer.skipped) {
		marks.set(answer.skillId, { kind: 'void' });
		return { marks, asked };
	}

	const confident =
		!answer.skipped && answer.confidence !== null && answer.confidence >= options.highConfidence;
	if (answer.outcome === 'correct' && !answer.skipped) {
		marks.set(answer.skillId, { kind: 'known', fragile: !confident });
		if (confident) {
			for (const ancestor of ancestorsOf(graph, answer.skillId)) {
				if (marks.get(ancestor)?.kind === 'open') {
					marks.set(ancestor, { kind: 'inferred_known', from: answer.skillId });
				}
			}
		}
	} else {
		marks.set(answer.skillId, { kind: 'unknown', confident, skipped: answer.skipped });
		for (const dependant of descendantsOf(graph, answer.skillId)) {
			if (marks.get(dependant)?.kind === 'open') {
				marks.set(dependant, { kind: 'blocked', by: answer.skillId });
			}
		}
	}
	return { marks, asked };
}

/** The state after the answers, in the order they were given. Pure: resuming is replaying. */
export function replayDiagnosis(
	graph: SkillGraph,
	answers: readonly ProbeAnswer[],
	options: DiagnosisOptions = defaultDiagnosisOptions
): DiagnosisState {
	return answers.reduce(
		(state, answer) => applyProbe(state, graph, answer, options),
		emptyDiagnosis(graph)
	);
}

const isOpen = (state: DiagnosisState, id: string) => state.marks.get(id)?.kind === 'open';

export interface ProbeChoice {
	skillId: string;
	/** The smaller of the open skills it requires and the open skills that require it. */
	score: number;
}

export interface SelectionInput {
	state: DiagnosisState;
	graph: SkillGraph;
	/** Skills that still have a probe the learner has not seen. Others are never chosen. */
	available: ReadonlySet<string>;
	/** Exam weight per skill, between 0 and 1, for ties. */
	weights: ReadonlyMap<string, number>;
	/** The answers in order, to find the skill that was answered wrongly last. */
	answers?: readonly ProbeAnswer[];
}

/**
 * The next probe: the open skill whose answer settles the most others, the one that maximises
 * the smaller of its open prerequisites and its open dependants (a correct answer settles the
 * first, a wrong one the second). Ties go to the higher exam weight, then to the identifier, so
 * the same state always gives the same probe. After a wrong answer, the direct prerequisites of
 * that skill that are still open are probed first, by the same rule.
 *
 * Never chooses a skill that is settled, blocked behind an unknown skill, already asked, or
 * without a probe.
 */
export function selectProbe(input: SelectionInput): ProbeChoice | null {
	const { state, graph, available, weights } = input;
	const candidates = graph.skills.filter((id) => isOpen(state, id) && available.has(id));
	if (candidates.length === 0) return null;

	let pool = candidates;
	const wrong = [...(input.answers ?? [])].reverse().filter((answer) => {
		const mark = state.marks.get(answer.skillId);
		return mark?.kind === 'unknown';
	});
	for (const answer of wrong) {
		const needs = (graph.prerequisites.get(answer.skillId) ?? []).filter((id) =>
			candidates.includes(id)
		);
		if (needs.length > 0) {
			pool = needs;
			break;
		}
	}

	let best: ProbeChoice | null = null;
	for (const id of pool) {
		const above = [...ancestorsOf(graph, id)].filter((other) => isOpen(state, other)).length;
		const below = [...descendantsOf(graph, id)].filter((other) => isOpen(state, other)).length;
		const score = Math.min(above, below);
		if (best === null) {
			best = { skillId: id, score };
			continue;
		}
		const weight = weights.get(id) ?? 0;
		const bestWeight = weights.get(best.skillId) ?? 0;
		if (
			score > best.score ||
			(score === best.score && weight > bestWeight) ||
			(score === best.score && weight === bestWeight && id < best.skillId)
		) {
			best = { skillId: id, score };
		}
	}
	return best;
}

/**
 * Why the diagnosis is over, or null when it goes on. It ends when no skill can be asked any
 * more (every skill is settled, or the rest has no probe) or after `maxProbes` answers. The
 * learner may also stop at any time; the caller handles that. Each probe settles the skill it
 * asks about, so the number of probes is bounded by both the limit and the number of skills.
 */
export function stopReason(
	input: SelectionInput,
	options: DiagnosisOptions = defaultDiagnosisOptions
): StopReason | null {
	if (input.state.asked.length >= options.maxProbes) return 'limit';
	return selectProbe(input) === null ? 'settled' : null;
}

/** The three groups of the result view. Untested skills are not reported as unknown. */
export function summariseDiagnosis(graph: SkillGraph, state: DiagnosisState): DiagnosisSummary {
	const summary: DiagnosisSummary = {
		known: [],
		fragile: [],
		inferred: [],
		notKnown: [],
		misconceptions: [],
		untested: []
	};
	for (const id of graph.skills) {
		const mark = state.marks.get(id) ?? OPEN;
		switch (mark.kind) {
			case 'known':
				summary.known.push(id);
				if (mark.fragile) summary.fragile.push(id);
				break;
			case 'inferred_known':
				summary.known.push(id);
				summary.inferred.push(id);
				break;
			case 'unknown':
				summary.notKnown.push(id);
				if (mark.confident && !mark.skipped) summary.misconceptions.push(id);
				break;
			default:
				summary.untested.push(id);
		}
	}
	return summary;
}

/**
 * The order of the confirmation checks. A provisional skill that others were inferred from
 * goes first: its check settles the most (a failed one takes the inferred status from the
 * skills below it). Then the higher exam weight, fragile answers before sure ones, and the
 * identifier.
 */
export function confirmationOrder(
	graph: SkillGraph,
	provisional: readonly string[],
	weights: ReadonlyMap<string, number>,
	fragile: ReadonlySet<string> = new Set()
): string[] {
	const reach = (id: string) =>
		[...ancestorsOf(graph, id)].filter((other) => provisional.includes(other)).length;
	return [...provisional].sort((a, b) => {
		const byReach = reach(b) - reach(a);
		if (byReach !== 0) return byReach;
		const byWeight = (weights.get(b) ?? 0) - (weights.get(a) ?? 0);
		if (byWeight !== 0) return byWeight;
		const byFragile = Number(fragile.has(b)) - Number(fragile.has(a));
		if (byFragile !== 0) return byFragile;
		return a < b ? -1 : a > b ? 1 : 0;
	});
}
