import { describe, expect, it } from 'vitest';
import { normalizeTranslation, TranslationError, verifyQuotes } from './steps';
import type { TranslatedStep } from './models';

const answer = 'Aus 2x+1=7 folgt 2x=6. Also x=3 nach Satz binomial_thm.';

describe('verifyQuotes (T1)', () => {
	it('accepts exact substrings, numbered from 1', () => {
		const result = verifyQuotes(answer, [
			{ quote: 'Aus 2x+1=7 folgt 2x=6.' },
			{ quote: 'Also x=3' }
		]);
		expect(result).toEqual({
			ok: true,
			steps: [
				{ index: 1, quote: 'Aus 2x+1=7 folgt 2x=6.' },
				{ index: 2, quote: 'Also x=3' }
			]
		});
	});
	it.each([
		['a paraphrase', [{ quote: 'Aus 2x+1=7 ergibt sich 2x=6.' }], 'quote_not_verbatim'],
		['a different case', [{ quote: 'also x=3' }], 'quote_not_verbatim'],
		['changed spacing', [{ quote: 'Aus 2x + 1 = 7' }], 'quote_not_verbatim'],
		['an empty quote', [{ quote: '  ' }], 'quote_empty'],
		['no steps', [], 'no_steps'],
		['the same quote twice', [{ quote: 'Also x=3' }, { quote: 'Also x=3' }], 'quote_repeated']
	])('refuses %s', (_name, split, problem) => {
		const result = verifyQuotes(answer, split);
		expect(result.ok).toBe(false);
		expect(!result.ok && result.problem).toBe(problem);
	});
	it('refuses more than forty steps', () => {
		const long = Array.from({ length: 41 }, (_, i) => `s${i} `).join('');
		const split = Array.from({ length: 41 }, (_, i) => ({ quote: `s${i} ` }));
		expect(verifyQuotes(long, split)).toMatchObject({ ok: false, problem: 'too_many_steps' });
	});
});

const quoted = [
	{ index: 1, quote: 'Aus 2x+1=7 folgt 2x=6.' },
	{ index: 2, quote: 'Also x=3 nach Satz binomial_thm.' }
];
const step = (over: Partial<TranslatedStep>): TranslatedStep => ({
	index: 1,
	claim: '2 * x = 6',
	tactic: 'omega',
	facts: [],
	gapReason: null,
	...over
});

describe('normalizeTranslation (T2): the translator may not repair', () => {
	it('keeps a claim with an allowed justification', () => {
		const [first] = normalizeTranslation(quoted, [
			step({}),
			step({ index: 2, claim: 'x = 3', tactic: 'linarith', facts: ['step_1'] })
		]);
		expect(first).toMatchObject({ claim: '2 * x = 6', tactic: 'omega', gapReason: null });
	});
	it('keeps a fact that the learner named in the quote', () => {
		const result = normalizeTranslation(quoted, [
			step({}),
			step({ index: 2, claim: 'x = 3', tactic: 'simp', facts: ['binomial_thm'] })
		]);
		expect(result[1]).toMatchObject({ tactic: 'simp', facts: ['binomial_thm'] });
	});
	it('turns a fact the learner did not name into a gap', () => {
		const result = normalizeTranslation(quoted, [
			step({ tactic: 'simp', facts: ['Nat.add_comm'] }),
			step({ index: 2 })
		]);
		expect(result[0]).toMatchObject({ tactic: null, gapReason: 'uncited_fact', facts: [] });
	});
	it('does not accept a name that only occurs inside another word', () => {
		const result = normalizeTranslation(quoted, [
			step({}),
			step({ index: 2, tactic: 'simp', facts: ['thm'] })
		]);
		expect(result[1]).toMatchObject({ tactic: null, gapReason: 'uncited_fact' });
	});
	it('turns a citation of a later or the same step into a gap', () => {
		const result = normalizeTranslation(quoted, [
			step({ tactic: 'linarith', facts: ['step_2'] }),
			step({ index: 2, tactic: 'linarith', facts: ['step_2'] })
		]);
		expect(result.map((s) => s.gapReason)).toEqual(['uncited_fact', 'uncited_fact']);
	});
	it('turns facts on a tactic that takes none, and a missing fact on exact, into gaps', () => {
		const result = normalizeTranslation(quoted, [
			step({ tactic: 'omega', facts: ['step_1'] }),
			step({ index: 2, tactic: 'exact', facts: [] })
		]);
		expect(result.map((s) => s.gapReason)).toEqual([
			'invalid_justification',
			'invalid_justification'
		]);
	});
	it('keeps a gap the translator marked, with its reason, and uses True when it gave no claim', () => {
		const result = normalizeTranslation(quoted, [
			step({ claim: null, tactic: null, gapReason: 'missing_lemma' }),
			step({ index: 2, tactic: null, claim: 'x = 3' })
		]);
		expect(result[0]).toMatchObject({ claim: 'True', tactic: null, gapReason: 'missing_lemma' });
		expect(result[1]).toMatchObject({ claim: 'x = 3', tactic: null });
	});
	it('turns a claim over several lines or with an assignment into a gap, never repairs it', () => {
		const result = normalizeTranslation(quoted, [
			step({ claim: 'x = 1\n#eval 1' }),
			step({ index: 2, claim: 'let y := 1; y = 1' })
		]);
		expect(result.map((s) => [s.tactic, s.gapReason])).toEqual([
			[null, 'invalid_claim'],
			[null, 'invalid_claim']
		]);
	});
	it.each([
		['a missing step', [step({})]],
		['an extra step', [step({}), step({ index: 2 }), step({ index: 3 })]],
		['a repeated index', [step({}), step({})]],
		['a wrong index', [step({}), step({ index: 7 })]]
	])('ends the attempt on %s', (_name, translated) => {
		expect(() => normalizeTranslation(quoted, translated)).toThrow(TranslationError);
	});
});
