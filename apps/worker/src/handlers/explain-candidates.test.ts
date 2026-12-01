import { describe, expect, it } from 'vitest';
import { catalogueCandidates, explanationCandidates } from './explain-candidates';

const row = (n: number) => ({
	id: `00000000-0000-4000-8000-00000000000${n}`,
	label: `Belief ${n}`,
	descriptionMd: n % 2 === 0 ? '' : `Why ${n}`
});

describe('the misconception candidates of an explanation', () => {
	it('come from the catalogue of the skill, at most five', () => {
		const candidates = catalogueCandidates([1, 2, 3, 4, 5, 6, 7].map(row));
		expect(candidates.map((candidate) => candidate.label)).toEqual([
			'Belief 1',
			'Belief 2',
			'Belief 3',
			'Belief 4',
			'Belief 5'
		]);
		expect(candidates[0]?.description).toBe('Why 1');
		expect(candidates[1]?.description).toBeNull();
	});

	it('use the catalogue over what the item lists, and the item only without a catalogue', () => {
		const params = { misconceptions: [{ id: row(9).id, label: 'From the item' }] };
		expect(explanationCandidates([row(1)], params).map((c) => c.label)).toEqual(['Belief 1']);
		expect(explanationCandidates([], params).map((c) => c.label)).toEqual(['From the item']);
		expect(explanationCandidates([], { schema_version: 1 })).toEqual([]);
	});
});
