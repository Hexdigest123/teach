import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
	verdictOutcomes,
	verdictSources,
	type VerdictOutcome,
	type VerdictSource
} from './learning';
import { POLICY_V1 } from './policy';
import {
	isPass,
	resolveOutcome,
	resolveParts,
	type PartResult,
	type VerdictInput
} from './verdict';

const rules = POLICY_V1;
const gated = { resolution: { ...POLICY_V1.resolution, lean_gate_passed: true } };

const v = (source: VerdictSource, outcome: VerdictOutcome, score?: number): VerdictInput => ({
	source,
	outcome,
	score
});

describe('resolveOutcome', () => {
	it('resolves nothing to inconclusive', () => {
		expect(resolveOutcome([], rules)).toEqual({
			outcome: 'inconclusive',
			source: null,
			sources: [],
			score: null,
			conflict: false
		});
	});

	it.each(['correct', 'incorrect', 'partial'] as const)(
		'lets a single deterministic %s verdict decide',
		(outcome) => {
			for (const source of ['key', 'cas', 'tests'] as const) {
				expect(resolveOutcome([v(source, outcome)], rules)).toMatchObject({
					outcome,
					source,
					conflict: false
				});
			}
		}
	);

	it('lets a deterministic verdict outrank ai and self verdicts that disagree with it', () => {
		const resolution = resolveOutcome(
			[v('ai', 'correct'), v('self', 'correct'), v('cas', 'incorrect')],
			rules
		);
		expect(resolution).toMatchObject({ outcome: 'incorrect', source: 'cas' });
	});

	it('is inconclusive and flags the item when deterministic verdicts disagree', () => {
		expect(resolveOutcome([v('cas', 'correct'), v('key', 'incorrect')], rules)).toEqual({
			outcome: 'inconclusive',
			source: null,
			sources: [],
			score: null,
			conflict: true
		});
		expect(resolveOutcome([v('cas', 'correct'), v('tests', 'partial')], rules).conflict).toBe(true);
	});

	it('names the strongest source when deterministic verdicts agree', () => {
		const resolution = resolveOutcome([v('key', 'correct'), v('cas', 'correct')], rules);
		expect(resolution).toMatchObject({
			outcome: 'correct',
			source: 'cas',
			sources: ['cas', 'key']
		});
	});

	it('lets a later verdict of a source replace the earlier one, so a correction is an added verdict', () => {
		expect(resolveOutcome([v('cas', 'incorrect'), v('cas', 'correct')], rules)).toMatchObject({
			outcome: 'correct',
			conflict: false
		});
		expect(
			resolveOutcome([v('cas', 'correct'), v('key', 'correct'), v('key', 'incorrect')], rules)
		).toMatchObject({ outcome: 'inconclusive', conflict: true });
	});

	it('falls through when the deterministic verdict is itself inconclusive', () => {
		expect(resolveOutcome([v('cas', 'inconclusive')], rules).outcome).toBe('inconclusive');
		expect(
			resolveOutcome([v('cas', 'inconclusive'), v('ai', 'correct'), v('self', 'correct')], rules)
		).toMatchObject({ outcome: 'correct', source: 'ai+self' });
	});

	it('accepts ai and self verdicts that agree, as ai+self', () => {
		expect(resolveOutcome([v('self', 'incorrect'), v('ai', 'incorrect')], rules)).toMatchObject({
			outcome: 'incorrect',
			source: 'ai+self',
			sources: ['ai', 'self']
		});
	});

	it('does not accept an ai verdict alone, a self verdict alone, or ai and self that disagree', () => {
		expect(resolveOutcome([v('ai', 'correct')], rules).outcome).toBe('inconclusive');
		expect(resolveOutcome([v('self', 'correct')], rules).outcome).toBe('inconclusive');
		expect(resolveOutcome([v('ai', 'correct'), v('self', 'incorrect')], rules).outcome).toBe(
			'inconclusive'
		);
		expect(resolveOutcome([v('ai', 'inconclusive'), v('self', 'correct')], rules).outcome).toBe(
			'inconclusive'
		);
	});

	it('lists the sources of ai+self in a fixed order, whatever the order of the verdicts', () => {
		const verdicts = [v('self', 'correct'), v('ai', 'correct'), v('lean', 'correct')];
		const expected = ['ai', 'lean', 'self'];
		expect(resolveOutcome(verdicts, rules).sources).toEqual(expected);
		expect(resolveOutcome([...verdicts].reverse(), rules).sources).toEqual(expected);
	});

	it('counts lean like ai until its gate is passed', () => {
		expect(resolveOutcome([v('lean', 'correct')], rules).outcome).toBe('inconclusive');
		expect(resolveOutcome([v('lean', 'correct'), v('self', 'correct')], rules)).toMatchObject({
			outcome: 'correct',
			source: 'ai+self'
		});
		expect(
			resolveOutcome([v('lean', 'correct'), v('ai', 'incorrect'), v('self', 'correct')], rules)
				.outcome
		).toBe('inconclusive');
	});

	it('lets lean decide once its gate is passed', () => {
		expect(resolveOutcome([v('lean', 'incorrect')], gated)).toMatchObject({
			outcome: 'incorrect',
			source: 'lean'
		});
		expect(resolveOutcome([v('lean', 'correct'), v('cas', 'incorrect')], gated).conflict).toBe(
			true
		);
	});

	it('carries the smallest score of the deciding verdicts', () => {
		expect(resolveOutcome([v('key', 'partial', 0.5), v('cas', 'partial', 0.25)], rules).score).toBe(
			0.25
		);
		expect(resolveOutcome([v('key', 'correct')], rules).score).toBeNull();
	});
});

const source = fc.constantFrom(...verdictSources);
const outcome = fc.constantFrom(...verdictOutcomes);
const verdicts = fc.array(
	fc.record({ source, outcome, score: fc.option(fc.double({ min: 0, max: 1, noNaN: true })) }),
	{ maxLength: 8 }
);
const lastBySource = (list: VerdictInput[]) => [
	...new Map(list.map((verdict) => [verdict.source, verdict])).values()
];

describe('resolveOutcome properties', () => {
	it('never passes without a correct verdict from a deterministic source, or from ai and self together', () => {
		fc.assert(
			fc.property(verdicts, fc.boolean(), (list, leanDecides) => {
				const policy = { resolution: { ...rules.resolution, lean_gate_passed: leanDecides } };
				const resolution = resolveOutcome(list, policy);
				if (!isPass(resolution.outcome)) return;
				const latest = lastBySource(list);
				const deterministic: VerdictSource[] = leanDecides
					? ['key', 'cas', 'tests', 'lean']
					: ['key', 'cas', 'tests'];
				const decided = latest.some(
					(verdict) => deterministic.includes(verdict.source) && verdict.outcome === 'correct'
				);
				const together =
					latest.some((x) => x.source === 'ai' || x.source === 'lean') &&
					latest.some((x) => x.source === 'self' && x.outcome === 'correct');
				expect(decided || together).toBe(true);
			})
		);
	});

	it('never lets inconclusive verdicts alone produce a pass', () => {
		fc.assert(
			fc.property(
				fc.array(
					source.map((s) => v(s, 'inconclusive')),
					{ maxLength: 8 }
				),
				(list) => {
					expect(resolveOutcome(list, rules).outcome).toBe('inconclusive');
				}
			)
		);
	});

	it('gives the same resolution whatever the order of verdicts of different sources', () => {
		fc.assert(
			fc.property(verdicts, fc.integer(), (list, seed) => {
				// One verdict per source, so that only the order across sources varies.
				const unique = lastBySource(list);
				const shuffled = [...unique].sort(
					(a, b) => ((a.source.charCodeAt(0) * seed) % 7) - ((b.source.charCodeAt(0) * seed) % 7)
				);
				expect(resolveOutcome(shuffled, rules)).toEqual(resolveOutcome(unique, rules));
			})
		);
	});

	it('does not change when a verdict is repeated', () => {
		fc.assert(
			fc.property(verdicts, (list) => {
				expect(resolveOutcome([...list, ...list], rules)).toEqual(resolveOutcome(list, rules));
			})
		);
	});

	it('reports a conflict only for an inconclusive outcome without a source', () => {
		fc.assert(
			fc.property(verdicts, (list) => {
				const resolution = resolveOutcome(list, rules);
				if (resolution.conflict) {
					expect(resolution).toMatchObject({ outcome: 'inconclusive', source: null });
				}
				expect(resolution.source === null).toBe(resolution.outcome === 'inconclusive');
			})
		);
	});
});

const part = (outcomeOfPart: VerdictOutcome, points?: number, score?: number): PartResult => ({
	outcome: outcomeOfPart,
	points,
	score
});

describe('resolveParts', () => {
	it('is correct only if every part is', () => {
		expect(resolveParts([part('correct'), part('correct')]).outcome).toBe('correct');
		expect(resolveParts([part('correct'), part('incorrect')]).outcome).toBe('partial');
		expect(resolveParts([part('correct'), part('inconclusive')]).outcome).toBe('inconclusive');
		expect(resolveParts([part('correct'), part('partial')]).outcome).toBe('partial');
	});

	it('is incorrect when no part earns credit and one is wrong', () => {
		expect(resolveParts([part('incorrect'), part('incorrect')]).outcome).toBe('incorrect');
		expect(resolveParts([part('incorrect'), part('inconclusive')]).outcome).toBe('incorrect');
	});

	it('is inconclusive when nothing is known', () => {
		expect(resolveParts([part('inconclusive')]).outcome).toBe('inconclusive');
		expect(() => resolveParts([])).toThrow(RangeError);
	});

	it('sums the points of a mock exam, with the score share for partial parts', () => {
		expect(
			resolveParts([
				part('correct', 4),
				part('partial', 6, 0.5),
				part('incorrect', 5),
				part('inconclusive', 2)
			])
		).toMatchObject({ outcome: 'partial', points: 7, maxPoints: 17 });
	});

	it('never passes unless every part passed, and never awards more than the points', () => {
		const parts = fc.array(
			fc.record({
				outcome,
				points: fc.integer({ min: 0, max: 20 }),
				score: fc.option(fc.double({ min: -1, max: 2, noNaN: true }))
			}),
			{ minLength: 1, maxLength: 6 }
		);
		fc.assert(
			fc.property(parts, (list) => {
				const result = resolveParts(list);
				expect(isPass(result.outcome)).toBe(list.every((entry) => entry.outcome === 'correct'));
				expect(result.points).toBeGreaterThanOrEqual(0);
				expect(result.points).toBeLessThanOrEqual(result.maxPoints + 1e-9);
			})
		);
	});
});
