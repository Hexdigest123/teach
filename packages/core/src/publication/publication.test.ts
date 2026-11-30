import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PUBLICATION_THRESHOLD, publicationCoverage, type CoverageSkill } from './index';

const skill = (skillId: string, examWeight: number, approvedTemplates: number): CoverageSkill => ({
	skillId,
	examWeight,
	approvedTemplates
});

describe('publicationCoverage', () => {
	it('is the share of the exam weight that skills with an approved template carry', () => {
		const result = publicationCoverage([
			skill('a', 0.5, 1),
			skill('b', 0.3, 0),
			skill('c', 0.2, 2)
		]);
		expect(result).toMatchObject({
			coverage: 0.7,
			threshold: DEFAULT_PUBLICATION_THRESHOLD,
			reached: true,
			basis: 'exam_weight',
			covered: ['a', 'c'],
			uncovered: ['b']
		});
	});

	it('is not reached below the threshold, and lists what is missing, heaviest first', () => {
		const result = publicationCoverage([
			skill('a', 0.5, 0),
			skill('b', 0.1, 0),
			skill('c', 0.3, 1),
			skill('d', 0.1, 0)
		]);
		expect(result.reached).toBe(false);
		expect(result.coverage).toBe(0.3);
		expect(result.uncovered).toEqual(['a', 'b', 'd']);
	});

	it('is reached exactly at the threshold, whatever the rounding of the weights', () => {
		const result = publicationCoverage([skill('a', 0.1 + 0.2, 1), skill('b', 0.4, 0)], 0.3 / 0.7);
		expect(result.reached).toBe(true);
		expect(publicationCoverage([skill('a', 0.6, 1), skill('b', 0.4, 0)]).reached).toBe(true);
	});

	it('counts every skill the same when no exam gave a weight', () => {
		const result = publicationCoverage([skill('a', 0, 1), skill('b', 0, 1), skill('c', 0, 0)]);
		expect(result).toMatchObject({ basis: 'equal', covered: ['a', 'b'] });
		expect(result.coverage).toBeCloseTo(2 / 3);
		expect(result.reached).toBe(true);
	});

	it('does not publish a course without skills', () => {
		expect(publicationCoverage([])).toMatchObject({ coverage: 0, reached: false });
	});

	it('refuses a threshold that is not a share', () => {
		expect(() => publicationCoverage([], 0)).toThrow(RangeError);
		expect(() => publicationCoverage([], 1.2)).toThrow(RangeError);
	});

	it('never goes down when a template is approved, and stays within 0 and 1', () => {
		fc.assert(
			fc.property(
				fc.array(fc.record({ weight: fc.double({ min: 0, max: 1, noNaN: true }), n: fc.nat(3) }), {
					maxLength: 12
				}),
				fc.nat(11),
				(rows, which) => {
					const before = rows.map((row, i) => skill(`s${i}`, row.weight, row.n));
					const after = before.map((row, i) =>
						i === which ? { ...row, approvedTemplates: row.approvedTemplates + 1 } : row
					);
					const a = publicationCoverage(before).coverage;
					const b = publicationCoverage(after).coverage;
					expect(b).toBeGreaterThanOrEqual(a);
					expect(a).toBeGreaterThanOrEqual(0);
					expect(b).toBeLessThanOrEqual(1);
				}
			)
		);
	});
});
