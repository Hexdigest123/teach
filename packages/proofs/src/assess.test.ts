import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { scoreAssessment, zeroAssessment, type RawCriterion } from './assess';
import { combineAssessments, selfVerdict } from './combine';
import { locateQuote } from './quote';
import { belowMinimum, parseRubric, type Rubric } from './rubric';

const rubric = parseRubric({
	schema_version: 1,
	primitive: 'rubric',
	criteria: [
		{ id: 'base', text: 'Proves the base case', points: 1 },
		{ id: 'step', text: 'Proves the induction step', points: 2 },
		{ id: 'end', text: 'Concludes', points: 1 }
	],
	pass_points: 3
}) as Rubric;

const answer = `Base case: for n = 1 the sum is 1 = 1(1+1)/2.
Assume the claim holds for n. Then the sum up to n+1 is n(n+1)/2 + (n+1) = (n+1)(n+2)/2.
Hence it holds for all n.`;

const allMet = (quote: string | null): RawCriterion[] =>
	rubric.criteria.map((criterion) => ({ id: criterion.id, met: true, quote }));

describe('a criterion without a verbatim quote is never awarded', () => {
	it('awards a criterion that is claimed and quoted verbatim', () => {
		const result = scoreAssessment(rubric, answer, [
			{ id: 'base', met: true, quote: 'for n = 1 the sum is 1' }
		]);
		expect(result.criteria[0]).toMatchObject({ awarded: true, quote: 'for n = 1 the sum is 1' });
		expect(result.points).toBe(1);
	});

	it('does not award a claim without a quote', () => {
		const result = scoreAssessment(rubric, answer, allMet(null));
		expect(result.points).toBe(0);
		expect(result.criteria.every((c) => !c.awarded && c.reason === 'no_quote')).toBe(true);
		expect(result.outcome).toBe('incorrect');
	});

	it('does not award a quote the learner never wrote, even a plausible one', () => {
		const result = scoreAssessment(rubric, answer, [
			{ id: 'step', met: true, quote: 'by the induction hypothesis the sum is n(n+1)/2' }
		]);
		expect(result.criteria[1]).toMatchObject({ awarded: false, reason: 'quote_not_found' });
	});

	it('does not award a tidied-up quote: case and symbols must match', () => {
		for (const quote of ['BASE CASE: for n = 1', 'for n = 1 the sum is 1 = 1(1 + 1)/2'] as const) {
			const result = scoreAssessment(rubric, answer, [{ id: 'base', met: true, quote }]);
			expect(result.criteria[0]!.awarded).toBe(false);
		}
	});

	it('does not award a quote that is too short to show anything', () => {
		const result = scoreAssessment(rubric, answer, [{ id: 'base', met: true, quote: 'n' }]);
		expect(result.criteria[0]).toMatchObject({ awarded: false, reason: 'quote_not_found' });
	});

	it('does not award what the grader says is not met, whatever the quote', () => {
		const result = scoreAssessment(rubric, answer, [
			{ id: 'base', met: false, quote: 'for n = 1 the sum is 1' }
		]);
		expect(result.criteria[0]).toMatchObject({ awarded: false, reason: 'not_met' });
	});

	it('finds a quote across a line break', () => {
		const found = locateQuote(answer, '1(1+1)/2. Assume the claim');
		expect(found).not.toBeNull();
		expect(answer.slice(found!.start, found!.end)).toBe('1(1+1)/2.\nAssume the claim');
	});

	it('property: whatever the grader claims, only criteria with a verbatim quote count', () => {
		const claim = fc.record({
			id: fc.constantFrom('base', 'step', 'end', 'unknown'),
			met: fc.boolean(),
			quote: fc.oneof(
				fc.constant(null),
				fc.string({ maxLength: 40 }),
				fc
					.nat(answer.length)
					.chain((start) => fc.nat(30).map((length) => answer.slice(start, start + length)))
			)
		});
		fc.assert(
			fc.property(fc.array(claim, { maxLength: 8 }), (claims) => {
				const result = scoreAssessment(rubric, answer, claims);
				for (const criterion of result.criteria) {
					if (!criterion.awarded) continue;
					const first = claims.find((c) => c.id === criterion.id)!;
					expect(first.met).toBe(true);
					// The quote is in the learner's text, character for character.
					expect(answer.slice(criterion.start!, criterion.end!)).toBe(criterion.quote);
					expect(locateQuote(answer, first.quote)).not.toBeNull();
				}
				expect(result.points).toBe(
					result.criteria.reduce((sum, c) => sum + (c.awarded ? c.points : 0), 0)
				);
			})
		);
	});
});

describe('two independent assessments', () => {
	const pass = scoreAssessment(rubric, answer, [
		{ id: 'base', met: true, quote: 'for n = 1 the sum is 1' },
		{ id: 'step', met: true, quote: 'n(n+1)/2 + (n+1) = (n+1)(n+2)/2' },
		{ id: 'end', met: true, quote: 'Hence it holds for all n.' }
	]);
	const fail = scoreAssessment(rubric, answer, [
		{ id: 'base', met: true, quote: 'for n = 1 the sum is 1' }
	]);
	const failWorse = zeroAssessment(rubric);

	it('disagreement on pass or fail is inconclusive, never a pass', () => {
		for (const [a, b] of [
			[pass, fail],
			[fail, pass],
			[pass, failWorse]
		] as const) {
			const verdict = combineAssessments(rubric, a, b);
			expect(verdict).toMatchObject({ outcome: 'inconclusive', agreed: false, score: null });
		}
	});

	it('agreement to pass is correct; agreement to fail follows the lower score', () => {
		expect(combineAssessments(rubric, pass, pass).outcome).toBe('correct');
		expect(combineAssessments(rubric, fail, fail).outcome).toBe('partial');
		expect(combineAssessments(rubric, fail, failWorse)).toMatchObject({
			outcome: 'incorrect',
			agreed: true,
			points: 0
		});
	});

	it('property: a pass needs both assessments to pass', () => {
		const points = fc.integer({ min: 0, max: 4 });
		fc.assert(
			fc.property(points, points, (a, b) => {
				const make = (n: number) => ({ ...pass, points: n, passed: n >= rubric.passPoints });
				const verdict = combineAssessments(rubric, make(a), make(b));
				if (verdict.outcome === 'correct') {
					expect(a).toBeGreaterThanOrEqual(rubric.passPoints);
					expect(b).toBeGreaterThanOrEqual(rubric.passPoints);
				}
				if (a >= rubric.passPoints !== b >= rubric.passPoints) {
					expect(verdict.outcome).toBe('inconclusive');
				}
			})
		);
	});
});

describe('the rest of the rubric rules', () => {
	it('an empty answer or one below the minimum length is zero by rule', () => {
		expect(belowMinimum(rubric, '')).toBe(true);
		expect(belowMinimum(rubric, '   \n  ')).toBe(true);
		expect(belowMinimum(rubric, 'x'.repeat(rubric.minChars - 1))).toBe(true);
		expect(belowMinimum(rubric, answer)).toBe(false);
	});

	it('the self verdict counts the ticked criteria of the rubric and nothing else', () => {
		expect(selfVerdict(rubric, ['base', 'step', 'end'])).toMatchObject({ outcome: 'correct' });
		expect(selfVerdict(rubric, ['base'])).toMatchObject({ outcome: 'partial', points: 1 });
		expect(selfVerdict(rubric, ['nope'])).toMatchObject({ outcome: 'incorrect', points: 0 });
	});

	it('refuses a rubric that cannot be passed or repeats an id', () => {
		const criteria = [{ id: 'a', text: 'A', points: 1 }];
		expect(parseRubric({ schema_version: 1, criteria, pass_points: 2 })).toBeNull();
		expect(parseRubric({ schema_version: 1, criteria: [...criteria, ...criteria] })).toBeNull();
		expect(parseRubric({ schema_version: 1, criteria: [] })).toBeNull();
	});
});
