import { describe, expect, it } from 'vitest';
import { validCitations } from './explain-citations';

const a = '0197a0a0-0000-7000-8000-00000000000a';
const b = '0197a0a0-0000-7000-8000-00000000000b';
const text = 'The matrix has three eigenvalues. They are distinct, so it is diagonalisable.';

describe('the citations of an explanation', () => {
	it('keeps a passage that was offered, with the sentence that rests on it', () => {
		expect(
			validCitations(
				[{ passageId: a, sentence: 'They are distinct, so it is diagonalisable.' }],
				text,
				[a]
			)
		).toEqual([{ passageId: a, sentence: 'They are distinct, so it is diagonalisable.' }]);
	});

	it('drops an id the model made up', () => {
		expect(validCitations([{ passageId: b, sentence: 'x' }], text, [a])).toEqual([]);
	});

	it('keeps the passage but not a sentence that is not in the explanation', () => {
		expect(validCitations([{ passageId: a, sentence: 'Something else.' }], text, [a])).toEqual([
			{ passageId: a, sentence: null }
		]);
	});

	it('cites a passage once and at most three passages', () => {
		const ids = ['1', '2', '3', '4'].map((n) => `0197a0a0-0000-7000-8000-00000000001${n}`);
		const cited = [a, a, ...ids].map((passageId) => ({ passageId, sentence: '' }));
		const kept = validCitations(cited, text, [a, ...ids]);
		expect(kept.map((c) => c.passageId)).toEqual([a, ids[0], ids[1]]);
	});
});
