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
 * - wrong and not confident: `uncertain` until the skill was answered wrongly `wrongToBlock`
 *   times; its prerequisites are probed next and it may be probed again. At that count it is
 *   unknown, and every skill that requires it is blocked (it stays unseen and is not asked);
 * - wrong and confident: the same, a misconception is suspected, and with
 *   `blockOnConfidentWrong` it is unknown at once;
 * - "I don't know" or a skip: unknown at once. The learner said so; it is not a slip.
 *
 * Under policy version 1 (`wrongToBlock` 1) every wrong answer is unknown at once, as before.
 * A correct answer after a wrong one is known and fragile and infers nothing: the evidence is
 * mixed. An inference only fills skills nobody has said anything about, so the order of the
 * answers never overwrites evidence, and an answer to a skill replaces what was only concluded
 * about it. A pending or undecided answer settles nothing. A skill that is known or unknown keeps
 * its result.
 */
export function applyProbe(
	state: DiagnosisState,
	graph: SkillGraph,
	answer: ProbeAnswer,
	options: DiagnosisOptions = defaultDiagnosisOptions
): DiagnosisState {
	if (!state.marks.has(answer.skillId)) return state;
	const own = state.marks.get(answer.skillId)!;
	// An answer of the learner is evidence; a conclusion drawn from the graph gives way to it.
	if (own.kind === 'known' || own.kind === 'unknown') return state;
	const marks = new Map(state.marks);
	const again = own.kind === 'uncertain' ? own : null;
	// Every answer to an uncertain skill is one more probe; otherwise a skill is listed once.
	const asked =
		again !== null || !state.asked.includes(answer.skillId)
			? [...state.asked, answer.skillId]
			: state.asked;

	const undecided =
		answer.outcome === 'pending' || (answer.outcome === 'inconclusive' && !answer.skipped);
	if (undecided) {
		if (again !== null) marks.set(answer.skillId, { ...again, tries: again.tries + 1 });
		else marks.set(answer.skillId, { kind: answer.outcome === 'pending' ? 'waiting' : 'void' });
		return { marks, asked };
	}

	const confident =
		!answer.skipped && answer.confidence !== null && answer.confidence >= options.highConfidence;
	if (answer.outcome === 'correct' && !answer.skipped) {
		marks.set(answer.skillId, { kind: 'known', fragile: again !== null || !confident });
		if (confident && again === null) {
			for (const ancestor of ancestorsOf(graph, answer.skillId)) {
				if (marks.get(ancestor)?.kind === 'open') {
					marks.set(ancestor, { kind: 'inferred_known', from: answer.skillId });
				}
			}
		}
		return { marks, asked };
	}

	const wrong = (again?.wrong ?? 0) + 1;
	const blocks =
		answer.skipped || wrong >= options.wrongToBlock || (confident && options.blockOnConfidentWrong);
	if (!blocks) {
		marks.set(answer.skillId, {
			kind: 'uncertain',
			wrong,
			tries: (again?.tries ?? 0) + 1,
			confident: confident || (again?.confident ?? false)
		});
		return { marks, asked };
	}
	marks.set(answer.skillId, {
		kind: 'unknown',
		confident: confident || (again?.confident ?? false),
		skipped: answer.skipped
	});
	for (const dependant of descendantsOf(graph, answer.skillId)) {
		if (marks.get(dependant)?.kind === 'open') {
			marks.set(dependant, { kind: 'blocked', by: answer.skillId });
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

/**
 * Whether a skill may be asked: open, or uncertain with probes left (fewer than `wrongToBlock`)
 * and nothing it requires known to be unknown.
 */
function isAskable(
	state: DiagnosisState,
	graph: SkillGraph,
	id: string,
	options: DiagnosisOptions
): boolean {
	const mark = state.marks.get(id);
	if (mark?.kind === 'open') return true;
	if (mark?.kind !== 'uncertain' || mark.tries >= options.wrongToBlock) return false;
	return ![...ancestorsOf(graph, id)].some((other) => state.marks.get(other)?.kind === 'unknown');
}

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
	/** The policy's options; version 1 when absent. */
	options?: DiagnosisOptions;
}

/**
 * The next probe: the open skill whose answer settles the most others, the one that maximises
 * the smaller of its open prerequisites and its open dependants (a correct answer settles the
 * first, a wrong one the second). Ties go to the higher exam weight, then to the identifier, so
 * the same state always gives the same probe. After a wrong answer, the direct prerequisites of
 * that skill that are still open are probed first, by the same rule; when none is left, an
 * uncertain skill is probed again.
 *
 * Never chooses a skill that is settled, blocked behind an unknown skill, already asked (an
 * uncertain skill excepted), or without a probe.
 */
export function selectProbe(input: SelectionInput): ProbeChoice | null {
	const { state, graph, available, weights } = input;
	const options = input.options ?? defaultDiagnosisOptions;
	const candidates = graph.skills.filter(
		(id) => available.has(id) && isAskable(state, graph, id, options)
	);
	if (candidates.length === 0) return null;

	let pool = candidates;
	const wrong = [...(input.answers ?? [])].reverse().filter((answer) => {
		const mark = state.marks.get(answer.skillId);
		return mark?.kind === 'unknown' || mark?.kind === 'uncertain';
	});
	for (const answer of wrong) {
		const needs = (graph.prerequisites.get(answer.skillId) ?? []).filter((id) =>
			candidates.includes(id)
		);
		if (needs.length > 0) {
			pool = needs;
			break;
		}
		if (candidates.includes(answer.skillId)) {
			pool = [answer.skillId];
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
 * learner may also stop at any time; the caller handles that. A skill is asked at most
 * `wrongToBlock` times, so the number of probes is bounded by the limit and by that many per
 * skill.
 */
export function stopReason(
	input: SelectionInput,
	options: DiagnosisOptions = defaultDiagnosisOptions
): StopReason | null {
	if (input.state.asked.length >= options.maxProbes) return 'limit';
	return selectProbe({ ...input, options }) === null ? 'settled' : null;
}

/** The three groups of the result view. Untested skills are not reported as unknown. */
export function summariseDiagnosis(graph: SkillGraph, state: DiagnosisState): DiagnosisSummary {
	const summary: DiagnosisSummary = {
		known: [],
		fragile: [],
		inferred: [],
		notKnown: [],
		misconceptions: [],
		uncertain: [],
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
			case 'uncertain':
				summary.notKnown.push(id);
				summary.uncertain.push(id);
				if (mark.confident) summary.misconceptions.push(id);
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
