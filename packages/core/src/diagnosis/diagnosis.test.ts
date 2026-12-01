import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { makeGraph, type SkillGraph } from '../status/graph';
import {
	applyProbe,
	confirmationOrder,
	emptyDiagnosis,
	replayDiagnosis,
	selectProbe,
	stopReason,
	summariseDiagnosis
} from './engine';
import {
	hiddenSteps,
	isUsablePlan,
	nextCursor,
	planIntroduction,
	principleChoices,
	readWorkedSteps
} from './introduction';
import { chosenMisconceptions } from './misconception';
import { chooseValidationProbes, seedOfText } from './validation';
import { POLICY_V1, POLICY_V2 } from '../policy';
import {
	defaultDiagnosisOptions,
	diagnosisOptionsOf,
	MAX_PROBES,
	type DiagnosisOptions,
	type DiagnosisState,
	type ProbeAnswer
} from './types';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `s${String(i).padStart(2, '0')}`);

/** A chain a <- b <- c: c requires b, b requires a. */
const chain = (n: number): SkillGraph => {
	const skills = ids(n);
	return makeGraph(
		skills,
		skills.slice(1).map((to, i) => ({ from: skills[i]!, to }))
	);
};

/** A random acyclic graph: an edge only goes from a lower to a higher index. */
const graphArb = fc.integer({ min: 1, max: 40 }).chain((n) =>
	fc.array(fc.tuple(fc.nat(n - 1), fc.nat(n - 1)), { maxLength: n * 2 }).map((pairs) =>
		makeGraph(
			ids(n),
			pairs.filter(([a, b]) => a < b).map(([a, b]) => ({ from: ids(n)[a]!, to: ids(n)[b]! }))
		)
	)
);

const allAvailable = (graph: SkillGraph) => new Set(graph.skills);
const noWeights = new Map<string, number>();

/** Runs a whole diagnosis with a learner who answers by a function of the skill. */
function run(
	graph: SkillGraph,
	answerOf: (skillId: string, step: number) => Omit<ProbeAnswer, 'skillId'>,
	available: ReadonlySet<string> = allAvailable(graph),
	weights: ReadonlyMap<string, number> = noWeights,
	options: DiagnosisOptions = defaultDiagnosisOptions
) {
	const answers: ProbeAnswer[] = [];
	let state = emptyDiagnosis(graph);
	const picks: { skillId: string; before: DiagnosisState }[] = [];
	for (let guard = 0; guard < 1000; guard += 1) {
		const input = { state, graph, available, weights, answers, options };
		if (stopReason(input, options) !== null) return { state, answers, picks, ended: true };
		const choice = selectProbe(input)!;
		picks.push({ skillId: choice.skillId, before: state });
		const answer = { skillId: choice.skillId, ...answerOf(choice.skillId, answers.length) };
		answers.push(answer);
		state = applyProbe(state, graph, answer, options);
	}
	return { state, answers, picks, ended: false };
}

const sure = (correct: boolean): Omit<ProbeAnswer, 'skillId'> => ({
	outcome: correct ? 'correct' : 'incorrect',
	confidence: 4,
	skipped: false
});

describe('options from the policy', () => {
	it('version 1 gives the old defaults and every option comes from the policy', () => {
		expect(diagnosisOptionsOf(POLICY_V1)).toEqual(defaultDiagnosisOptions);
		const options = diagnosisOptionsOf({
			...POLICY_V2,
			mastery: { ...POLICY_V2.mastery, high_confidence: 4 },
			diagnosis: { ...POLICY_V2.diagnosis, max_probes: 7 }
		});
		expect(options).toMatchObject({ highConfidence: 4, maxProbes: 7 });
	});
});

describe('inference', () => {
	const graph = chain(4); // s00 <- s01 <- s02 <- s03

	it('a confident correct answer makes the skill and everything below it known', () => {
		const state = applyProbe(emptyDiagnosis(graph), graph, { skillId: 's02', ...sure(true) });
		expect(state.marks.get('s02')).toEqual({ kind: 'known', fragile: false });
		expect(state.marks.get('s01')).toEqual({ kind: 'inferred_known', from: 's02' });
		expect(state.marks.get('s00')).toEqual({ kind: 'inferred_known', from: 's02' });
		expect(state.marks.get('s03')).toEqual({ kind: 'open' });
	});

	it('a correct answer without confidence is known and fragile and infers nothing', () => {
		const state = applyProbe(emptyDiagnosis(graph), graph, {
			skillId: 's02',
			outcome: 'correct',
			confidence: 2,
			skipped: false
		});
		expect(state.marks.get('s02')).toEqual({ kind: 'known', fragile: true });
		expect(state.marks.get('s01')).toEqual({ kind: 'open' });
	});

	it('a wrong answer blocks what requires the skill and leaves the prerequisites to be probed', () => {
		const state = applyProbe(emptyDiagnosis(graph), graph, { skillId: 's01', ...sure(false) });
		expect(state.marks.get('s01')).toEqual({ kind: 'unknown', confident: true, skipped: false });
		expect(state.marks.get('s02')).toEqual({ kind: 'blocked', by: 's01' });
		expect(state.marks.get('s03')).toEqual({ kind: 'blocked', by: 's01' });
		expect(state.marks.get('s00')).toEqual({ kind: 'open' });
	});

	it('"I don\'t know" is unknown and not a misconception', () => {
		const state = applyProbe(emptyDiagnosis(graph), graph, {
			skillId: 's01',
			outcome: 'incorrect',
			confidence: null,
			skipped: true
		});
		expect(summariseDiagnosis(graph, state).misconceptions).toEqual([]);
		expect(summariseDiagnosis(graph, state).notKnown).toEqual(['s01']);
	});

	it('wrong and confident is recorded as a misconception', () => {
		const state = applyProbe(emptyDiagnosis(graph), graph, { skillId: 's01', ...sure(false) });
		expect(summariseDiagnosis(graph, state).misconceptions).toEqual(['s01']);
	});

	it('an undecided or pending answer settles nothing and is not reported as unknown', () => {
		for (const outcome of ['inconclusive', 'pending'] as const) {
			const state = applyProbe(emptyDiagnosis(graph), graph, {
				skillId: 's01',
				outcome,
				confidence: 4,
				skipped: false
			});
			const summary = summariseDiagnosis(graph, state);
			expect(summary.notKnown).toEqual([]);
			expect(summary.untested).toContain('s01');
			expect(summary.known).toEqual([]);
		}
	});

	it('does not overwrite what an earlier answer said, and an answer replaces a conclusion', () => {
		let state = applyProbe(emptyDiagnosis(graph), graph, { skillId: 's03', ...sure(true) });
		state = applyProbe(state, graph, { skillId: 's00', ...sure(false) });
		expect(state.marks.get('s00')).toMatchObject({ kind: 'unknown' });
		expect(state.marks.get('s01')).toMatchObject({ kind: 'inferred_known' });
		state = applyProbe(state, graph, { skillId: 's00', ...sure(true) });
		expect(state.marks.get('s00')).toMatchObject({ kind: 'unknown' });
	});
});

describe('selection', () => {
	it('bisects a chain: the middle skill settles the most', () => {
		const graph = chain(7);
		const choice = selectProbe({
			state: emptyDiagnosis(graph),
			graph,
			available: allAvailable(graph),
			weights: noWeights
		});
		expect(choice?.skillId).toBe('s03');
	});

	it('breaks ties by exam weight and then by identifier', () => {
		const graph = makeGraph(ids(3), []);
		const input = { state: emptyDiagnosis(graph), graph, available: allAvailable(graph) };
		expect(selectProbe({ ...input, weights: new Map() })?.skillId).toBe('s00');
		expect(selectProbe({ ...input, weights: new Map([['s02', 0.4]]) })?.skillId).toBe('s02');
	});

	it('probes the direct prerequisites of a skill answered wrongly next', () => {
		const graph = makeGraph(ids(5), [
			{ from: 's00', to: 's04' },
			{ from: 's01', to: 's04' },
			{ from: 's02', to: 's03' }
		]);
		const answers: ProbeAnswer[] = [{ skillId: 's04', ...sure(false) }];
		const state = replayDiagnosis(graph, answers);
		const next = selectProbe({
			state,
			graph,
			available: allAvailable(graph),
			weights: new Map([['s03', 1]]),
			answers
		});
		expect(['s00', 's01']).toContain(next?.skillId);
	});

	it('never chooses a skill without a probe', () => {
		const graph = chain(3);
		const choice = selectProbe({
			state: emptyDiagnosis(graph),
			graph,
			available: new Set(['s02']),
			weights: noWeights
		});
		expect(choice?.skillId).toBe('s02');
		expect(
			selectProbe({
				state: emptyDiagnosis(graph),
				graph,
				available: new Set(),
				weights: noWeights
			})
		).toBeNull();
	});
});

describe('stopping and the whole run (property tests)', () => {
	const answerArb = fc.array(
		fc.record({
			outcome: fc.constantFrom('correct', 'incorrect', 'partial', 'inconclusive'),
			confidence: fc.constantFrom(null, 1, 2, 3, 4),
			skipped: fc.boolean()
		}),
		{ minLength: 1, maxLength: 60 }
	);

	it('terminates within the limit and asks each skill at most once, whatever the learner does', () => {
		fc.assert(
			fc.property(graphArb, answerArb, (graph, script) => {
				const result = run(graph, (_, step) => script[step % script.length]!);
				expect(result.ended).toBe(true);
				expect(result.answers.length).toBeLessThanOrEqual(MAX_PROBES);
				expect(result.answers.length).toBeLessThanOrEqual(graph.skills.length);
				const asked = result.answers.map((a) => a.skillId);
				expect(new Set(asked).size).toBe(asked.length);
			}),
			{ numRuns: 300 }
		);
	});

	it('never asks a settled skill, one behind an unknown prerequisite, or one without a probe', () => {
		fc.assert(
			fc.property(
				graphArb,
				answerArb,
				fc.array(fc.boolean(), { minLength: 40, maxLength: 40 }),
				(graph, script, hasProbe) => {
					const available = new Set(graph.skills.filter((_, i) => hasProbe[i]));
					const result = run(graph, (_, step) => script[step % script.length]!, available);
					for (const pick of result.picks) {
						expect(available.has(pick.skillId)).toBe(true);
						expect(pick.before.marks.get(pick.skillId)).toEqual({ kind: 'open' });
						// No skill it requires, directly or not, is unknown at that point.
						const needs = [...(graph.prerequisites.get(pick.skillId) ?? [])];
						while (needs.length > 0) {
							const need = needs.pop()!;
							expect(pick.before.marks.get(need)?.kind).not.toBe('unknown');
							needs.push(...(graph.prerequisites.get(need) ?? []));
						}
					}
				}
			),
			{ numRuns: 300 }
		);
	});

	it('is settled when it stops before the limit: nothing that could be asked is left open', () => {
		fc.assert(
			fc.property(graphArb, answerArb, (graph, script) => {
				const result = run(graph, (_, step) => script[step % script.length]!);
				if (result.answers.length < MAX_PROBES) {
					for (const mark of result.state.marks.values()) expect(mark.kind).not.toBe('open');
				}
			}),
			{ numRuns: 200 }
		);
	});

	it('draws only true conclusions from a learner who knows a prerequisite-closed set and answers honestly', () => {
		fc.assert(
			fc.property(
				graphArb,
				fc.array(fc.boolean(), { minLength: 40, maxLength: 40 }),
				(graph, bits) => {
					// What the learner really knows: closed under prerequisites.
					const seeds = graph.skills.filter((_, i) => bits[i]);
					const knows = new Set<string>();
					const add = (id: string) => {
						if (knows.has(id)) return;
						knows.add(id);
						for (const need of graph.prerequisites.get(id) ?? []) add(need);
					};
					seeds.forEach(add);
					const result = run(graph, (id) => sure(knows.has(id)));
					const summary = summariseDiagnosis(graph, result.state);
					for (const id of summary.known) expect(knows.has(id)).toBe(true);
					for (const id of summary.notKnown) expect(knows.has(id)).toBe(false);
					// Blocked skills are behind a skill the learner does not know, so they are not known either.
					for (const [id, mark] of result.state.marks) {
						if (mark.kind === 'blocked') expect(knows.has(id)).toBe(false);
					}
					// With a probe for every skill and no limit hit, every skill is settled.
					if (result.answers.length < MAX_PROBES) {
						for (const mark of result.state.marks.values()) expect(mark.kind).not.toBe('open');
						// What is untested is exactly what stands behind an unknown skill.
						for (const id of summary.untested)
							expect(result.state.marks.get(id)?.kind).toBe('blocked');
					}
				}
			),
			{ numRuns: 300 }
		);
	});

	it('needs few probes on a chain', () => {
		const graph = chain(16);
		const knows = new Set(ids(16).slice(0, 9));
		const result = run(graph, (id) => sure(knows.has(id)));
		expect(result.answers.length).toBeLessThanOrEqual(6);
		expect(summariseDiagnosis(graph, result.state).known).toEqual(ids(16).slice(0, 9));
	});

	it('replaying the answers gives the state the run ended in, in any split', () => {
		fc.assert(
			fc.property(graphArb, answerArb, (graph, script) => {
				const result = run(graph, (_, step) => script[step % script.length]!);
				const replayed = replayDiagnosis(graph, result.answers);
				expect([...replayed.marks]).toEqual([...result.state.marks]);
				expect(replayed.asked).toEqual(result.state.asked);
			}),
			{ numRuns: 200 }
		);
	});

	it('stops at the limit', () => {
		const graph = makeGraph(ids(40), []);
		const result = run(graph, () => sure(false));
		expect(result.answers).toHaveLength(MAX_PROBES);
		const summary = summariseDiagnosis(graph, result.state);
		expect(summary.notKnown).toHaveLength(MAX_PROBES);
		expect(summary.untested).toHaveLength(15);
	});
});

describe('the uncertain state (policy version 2)', () => {
	const v2 = diagnosisOptionsOf(POLICY_V2);
	const graph = chain(4); // s00 <- s01 <- s02 <- s03
	const unsure = (correct: boolean): Omit<ProbeAnswer, 'skillId'> => ({
		outcome: correct ? 'correct' : 'incorrect',
		confidence: 2,
		skipped: false
	});
	const next = (answers: ProbeAnswer[], options = v2) =>
		selectProbe({
			state: replayDiagnosis(graph, answers, options),
			graph,
			available: allAvailable(graph),
			weights: noWeights,
			answers,
			options
		})?.skillId;

	it('a wrong answer without confidence is uncertain and blocks nothing; the prerequisites come next, then the skill again', () => {
		const answers: ProbeAnswer[] = [{ skillId: 's02', ...unsure(false) }];
		const state = replayDiagnosis(graph, answers, v2);
		expect(state.marks.get('s02')).toEqual({
			kind: 'uncertain',
			wrong: 1,
			tries: 1,
			confident: false
		});
		expect(state.marks.get('s03')).toEqual({ kind: 'open' });
		expect(next(answers)).toBe('s01');
		answers.push({ skillId: 's01', ...sure(true) });
		expect(next(answers)).toBe('s02');
		const summary = summariseDiagnosis(graph, replayDiagnosis(graph, answers, v2));
		expect(summary.notKnown).toEqual(['s02']);
		expect(summary.uncertain).toEqual(['s02']);
		expect(summary.misconceptions).toEqual([]);
	});

	it('the second wrong answer blocks what requires the skill', () => {
		const answers: ProbeAnswer[] = [
			{ skillId: 's02', ...unsure(false) },
			{ skillId: 's02', ...unsure(false) }
		];
		const state = replayDiagnosis(graph, answers, v2);
		expect(state.marks.get('s02')).toEqual({ kind: 'unknown', confident: false, skipped: false });
		expect(state.marks.get('s03')).toEqual({ kind: 'blocked', by: 's02' });
		expect(state.asked).toEqual(['s02', 's02']);
	});

	it('a confident wrong answer and "I don\'t know" block at once', () => {
		for (const answer of [
			sure(false),
			{ outcome: 'incorrect' as const, confidence: null, skipped: true }
		]) {
			const state = replayDiagnosis(graph, [{ skillId: 's02', ...answer }], v2);
			expect(state.marks.get('s02')?.kind).toBe('unknown');
			expect(state.marks.get('s03')).toEqual({ kind: 'blocked', by: 's02' });
		}
	});

	it('without block_on_confident_wrong a confident wrong answer is uncertain and still a misconception', () => {
		const options = { ...v2, blockOnConfidentWrong: false };
		const state = replayDiagnosis(graph, [{ skillId: 's02', ...sure(false) }], options);
		expect(state.marks.get('s02')).toMatchObject({ kind: 'uncertain', confident: true });
		expect(summariseDiagnosis(graph, state).misconceptions).toEqual(['s02']);
	});

	it('a correct answer after a wrong one is known and fragile and infers nothing', () => {
		const state = replayDiagnosis(
			graph,
			[
				{ skillId: 's02', ...unsure(false) },
				{ skillId: 's02', ...sure(true) }
			],
			v2
		);
		expect(state.marks.get('s02')).toEqual({ kind: 'known', fragile: true });
		expect(state.marks.get('s01')).toEqual({ kind: 'open' });
	});

	it('is not asked again behind an unknown prerequisite, nor more often than wrong_to_block', () => {
		const answers: ProbeAnswer[] = [
			{ skillId: 's02', ...unsure(false) },
			{ skillId: 's01', ...sure(false) }
		];
		expect(next(answers)).toBe('s00');
		const undecided: ProbeAnswer[] = [
			{ skillId: 's02', ...unsure(false) },
			{ skillId: 's02', outcome: 'inconclusive', confidence: 2, skipped: false }
		];
		const state = replayDiagnosis(graph, undecided, v2);
		expect(state.marks.get('s02')).toMatchObject({ kind: 'uncertain', tries: 2 });
		expect(next(undecided)).not.toBe('s02');
	});

	it('version 1 options keep every wrong answer unknown at once', () => {
		const state = replayDiagnosis(graph, [{ skillId: 's02', ...unsure(false) }]);
		expect(state.marks.get('s02')).toEqual({ kind: 'unknown', confident: false, skipped: false });
		expect(state.marks.get('s03')).toEqual({ kind: 'blocked', by: 's02' });
	});

	const answerArb = fc.array(
		fc.record({
			outcome: fc.constantFrom('correct', 'incorrect', 'partial', 'inconclusive'),
			confidence: fc.constantFrom(null, 1, 2, 3, 4),
			skipped: fc.boolean()
		}),
		{ minLength: 1, maxLength: 60 }
	);

	it('terminates, asks a skill at most wrong_to_block times, never behind an unknown skill, and replays', () => {
		fc.assert(
			fc.property(graphArb, answerArb, fc.integer({ min: 1, max: 3 }), (graph, script, block) => {
				const options = { ...v2, wrongToBlock: block };
				const result = run(
					graph,
					(_, step) => script[step % script.length]!,
					allAvailable(graph),
					noWeights,
					options
				);
				expect(result.ended).toBe(true);
				expect(result.answers.length).toBeLessThanOrEqual(options.maxProbes);
				const counts = new Map<string, number>();
				for (const answer of result.answers)
					counts.set(answer.skillId, (counts.get(answer.skillId) ?? 0) + 1);
				for (const count of counts.values()) expect(count).toBeLessThanOrEqual(block);
				for (const pick of result.picks) {
					expect(['open', 'uncertain']).toContain(pick.before.marks.get(pick.skillId)?.kind);
					const needs = [...(graph.prerequisites.get(pick.skillId) ?? [])];
					while (needs.length > 0) {
						const need = needs.pop()!;
						expect(pick.before.marks.get(need)?.kind).not.toBe('unknown');
						needs.push(...(graph.prerequisites.get(need) ?? []));
					}
				}
				const replayed = replayDiagnosis(graph, result.answers, options);
				expect([...replayed.marks]).toEqual([...result.state.marks]);
				expect(replayed.asked).toEqual(result.state.asked);
			}),
			{ numRuns: 300 }
		);
	});

	it('draws only true conclusions from an unsure but honest learner', () => {
		fc.assert(
			fc.property(
				graphArb,
				fc.array(fc.boolean(), { minLength: 40, maxLength: 40 }),
				(graph, bits) => {
					const knows = new Set<string>();
					const add = (id: string) => {
						if (knows.has(id)) return;
						knows.add(id);
						for (const need of graph.prerequisites.get(id) ?? []) add(need);
					};
					graph.skills.filter((_, i) => bits[i]).forEach(add);
					const result = run(graph, (id) => unsure(knows.has(id)), allAvailable(graph), noWeights, {
						...v2,
						maxProbes: 1000
					});
					const summary = summariseDiagnosis(graph, result.state);
					for (const id of summary.known) expect(knows.has(id)).toBe(true);
					for (const id of summary.notKnown) expect(knows.has(id)).toBe(false);
					for (const [id, mark] of result.state.marks) {
						if (mark.kind === 'blocked') expect(knows.has(id)).toBe(false);
						expect(mark.kind).not.toBe('open');
					}
				}
			),
			{ numRuns: 200 }
		);
	});
});

describe('confirmation order', () => {
	it('puts the skill other provisional skills were inferred from first', () => {
		const graph = chain(4);
		const order = confirmationOrder(graph, ['s00', 's01', 's03'], noWeights);
		expect(order).toEqual(['s03', 's01', 's00']);
	});

	it('is the same whatever the order of the input', () => {
		fc.assert(
			fc.property(
				graphArb,
				fc.array(fc.boolean(), { minLength: 40, maxLength: 40 }),
				(graph, bits) => {
					const provisional = graph.skills.filter((_, i) => bits[i]);
					const a = confirmationOrder(graph, provisional, noWeights);
					const b = confirmationOrder(graph, [...provisional].reverse(), noWeights);
					expect(a).toEqual(b);
					expect([...a].sort()).toEqual([...provisional].sort());
				}
			)
		);
	});
});

describe('introduction plan', () => {
	const pools = {
		predict: ['p1'],
		example: ['e1', 'e2', 'e3'],
		stepped: ['c1'],
		task: ['t1', 't2']
	};

	it('gives a novice a prediction, two worked examples and a completion task', () => {
		expect(planIntroduction('novice', pools).map((s) => s.kind)).toEqual([
			'predict',
			'example',
			'example',
			'completion'
		]);
	});

	it('gives an intermediate learner a prediction and one faded example', () => {
		expect(planIntroduction('intermediate', pools).map((s) => s.kind)).toEqual([
			'predict',
			'faded'
		]);
	});

	it('gives an advanced learner the task first and the example after it', () => {
		const steps = planIntroduction('advanced', pools);
		expect(steps.map((s) => s.kind)).toEqual(['task', 'example']);
		expect(steps[0]!.itemId).toBe('t1');
	});

	it('leaves out what has no material, never reuses an item and never invents one', () => {
		const steps = planIntroduction('novice', {
			predict: [],
			example: ['e1'],
			stepped: [],
			task: ['t1']
		});
		expect(steps).toEqual([
			{ kind: 'example', itemId: 'e1' },
			{ kind: 'completion', itemId: 't1' }
		]);
		expect(
			planIntroduction('advanced', { predict: [], example: [], stepped: [], task: [] })
		).toEqual([]);
		expect(isUsablePlan([{ kind: 'example', itemId: 'e1' }])).toBe(false);
		expect(isUsablePlan(steps)).toBe(true);
	});

	it('cuts faded and completion steps from worked examples by hiding their last steps', () => {
		expect(hiddenSteps('completion', 4)).toBe(1);
		expect(hiddenSteps('faded', 2)).toBe(1);
		expect(hiddenSteps('faded', 3)).toBe(2);
		expect(hiddenSteps('faded', 5)).toBe(3);
		expect(hiddenSteps('faded', 1)).toBe(0);
		const stepped = {
			predict: ['p1'],
			example: ['e1', 'e2', 'w1', 'w2'],
			stepped: ['w1', 'w2'],
			task: ['t1'],
			stepCount: new Map([
				['w1', 3],
				['w2', 4]
			])
		};
		expect(planIntroduction('intermediate', stepped)).toEqual([
			{ kind: 'predict', itemId: 'p1' },
			{ kind: 'faded', itemId: 'w1', hidden: 2 }
		]);
		expect(planIntroduction('novice', stepped).at(-1)).toEqual({
			kind: 'completion',
			itemId: 'w1',
			hidden: 1
		});
		// Without a worked example that has steps, the step is a whole practice task.
		expect(planIntroduction('intermediate', { ...stepped, stepped: [] })[1]).toEqual({
			kind: 'faded',
			itemId: 't1'
		});
	});

	it('takes the two worked examples of a novice from different templates where it can', () => {
		const templateOf = new Map([
			['a1', 'A'],
			['a2', 'A'],
			['b1', 'B'],
			['c1', 'C']
		]);
		const steps = planIntroduction('novice', {
			predict: [],
			example: ['a1', 'a2', 'b1'],
			stepped: ['a2', 'c1'],
			task: [],
			templateOf
		});
		expect(steps.map((step) => step.itemId)).toEqual(['a1', 'b1', 'c1']);
		// One template only: two variants of it, never the same item twice.
		const one = planIntroduction('novice', {
			predict: [],
			example: ['a1', 'a2'],
			stepped: [],
			task: [],
			templateOf
		});
		expect(one.map((step) => step.itemId)).toEqual(['a1', 'a2']);
	});

	it('shows the example of an advanced learner after the task only after a failure, under that policy', () => {
		expect(planIntroduction('advanced', pools)).toEqual([
			{ kind: 'task', itemId: 't1' },
			{ kind: 'example', itemId: 'e1' }
		]);
		const steps = planIntroduction('advanced', pools, { advancedExample: 'after_failure' });
		expect(steps[1]).toEqual({ kind: 'example', itemId: 'e1', onlyAfterFailure: true });
		expect(nextCursor(steps, 0, () => true)).toBe(2);
		expect(nextCursor(steps, 0, () => false)).toBe(1);
		// Version 1: always shown.
		expect(nextCursor(planIntroduction('advanced', pools), 0, () => true)).toBe(1);
	});

	it('asks which principle justifies a step only when the example has two principles or more', () => {
		const steps = readWorkedSteps({
			schema_version: 1,
			steps: [
				{ text_md: 'Set up', principle: 'Definition' },
				{ text_md: 'Solve', principle: 'Theorem' },
				{ text_md: 'Check', principle: 'Definition' },
				{ text_md: 7, principle: 'Broken' }
			]
		});
		expect(steps).toHaveLength(3);
		expect(principleChoices(steps)).toEqual(['Definition', 'Theorem']);
		expect(principleChoices(steps.slice(0, 1))).toBeNull();
		expect(readWorkedSteps(null)).toEqual([]);
	});
});

describe('the misconception of a chosen option', () => {
	const choices = {
		schema_version: 1,
		options: [
			{ id: 'a', text_md: 'A' },
			{ id: 'b', text_md: 'B', misconception_id: 'm-swap' },
			{ id: 'c', text_md: 'C', misconception_id: 'm-sign' },
			{ id: 'd', text_md: 'D', misconception_id: 'm-swap' }
		]
	};

	it('names the misconception the chosen option carries', () => {
		expect(chosenMisconceptions(choices, 'b')).toEqual(['m-swap']);
		expect(chosenMisconceptions(choices, ['c', 'd', 'b'])).toEqual(['m-swap', 'm-sign']);
	});

	it('names nothing for an option without one, an unknown id, or another kind of answer', () => {
		expect(chosenMisconceptions(choices, 'a')).toEqual([]);
		expect(chosenMisconceptions(choices, 'z')).toEqual([]);
		expect(chosenMisconceptions(choices, { value: 'b' })).toEqual([]);
		expect(chosenMisconceptions(null, 'b')).toEqual([]);
	});
});

describe('validation probes', () => {
	// s00 <- s01 <- s02 <- s03, and s04 alone.
	const graph = makeGraph(ids(5), [
		{ from: 's00', to: 's01' },
		{ from: 's01', to: 's02' },
		{ from: 's02', to: 's03' }
	]);
	const state = replayDiagnosis(graph, [
		{ skillId: 's02', ...sure(true) },
		{ skillId: 's03', ...sure(false) },
		{ skillId: 's04', ...sure(false) }
	]);
	// Settled without being asked: s00 and s01 inferred known; nothing blocked behind s03 or s04.

	it('asks only skills settled without an answer, seeded and replayable', () => {
		const all = new Set(graph.skills);
		const picks = chooseValidationProbes(graph, state, all, 1, seedOfText('session-a'));
		expect(picks).toHaveLength(1);
		expect(['s00', 's01']).toContain(picks[0]!.skillId);
		expect(picks[0]!.kind).toBe('inferred_known');
		expect(chooseValidationProbes(graph, state, all, 1, seedOfText('session-a'))).toEqual(picks);
		expect(chooseValidationProbes(graph, state, all, 5, 7)).toHaveLength(2);
		expect(chooseValidationProbes(graph, state, new Set(['s00']), 5, 7)).toEqual([
			{ skillId: 's00', kind: 'inferred_known' }
		]);
		expect(chooseValidationProbes(graph, state, all, 0, 7)).toEqual([]);
	});

	it('tests blocked skills too, and draws differently for other seeds', () => {
		const blocked = replayDiagnosis(chain(6), [{ skillId: 's00', ...sure(false) }]);
		const all = new Set(chain(6).skills);
		const seen = new Set<string>();
		for (let seed = 0; seed < 40; seed += 1) {
			const [pick] = chooseValidationProbes(chain(6), blocked, all, 1, seed);
			expect(pick?.kind).toBe('blocked');
			seen.add(pick!.skillId);
		}
		expect(seen.size).toBeGreaterThan(1);
	});
});
