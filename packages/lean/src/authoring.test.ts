/* eslint-disable @typescript-eslint/require-await -- stand-ins for async ports answer at once */
import { describe, expect, it } from 'vitest';
import { authorStatement, MAX_PROOF_ROUNDS, MAX_STATEMENT_ROUNDS } from './authoring';
import { ModelFailure } from './models';
import { engine, fakeLean, proveResult, scriptedAuthoring } from './testing';

const input = {
	statementMd: 'Wenn 2x+1=7, dann x=3.',
	referenceProofMd: 'Subtrahiere 1, teile durch 2.'
};
const base = { status: 'done' as const, finished: true, elapsed_ms: 1, engine, global: [] };

describe('authorStatement (A1 to A5)', () => {
	it('is verified with a back-translation and no flags for a clean statement', async () => {
		const result = await authorStatement({ lean: fakeLean(), models: scriptedAuthoring() }, input);
		expect(result).toMatchObject({ status: 'verified', reason: 'ok', referenceProof: 'omega' });
		expect(result.backTranslationMd).toContain('x=3');
		expect(result.checks).toMatchObject({ elaborates: true, proved: true, flags: [] });
	});

	it('is unavailable when the statement never elaborates, after the round limit', async () => {
		const lean = fakeLean();
		lean.elaborate = async () => ({
			...base,
			ok: false,
			messages: [{ severity: 'error', line: 8, column: 0, end_line: 8, text: 'unknown' }],
			name: 't'
		});
		let tries = 0;
		const models = scriptedAuthoring({
			formaliseStatement: async ({ errors }) => (
				tries++,
				errors,
				await scriptedAuthoring().formaliseStatement({ statementMd: '', locale: 'de' })
			)
		});
		const result = await authorStatement({ lean, models }, input);
		expect(result).toMatchObject({ status: 'unavailable', reason: 'statement_does_not_elaborate' });
		expect(tries).toBe(MAX_STATEMENT_ROUNDS);
	});

	it('hands what Lean said to the next round of the proof, and is unavailable after the limit', async () => {
		const lean = fakeLean();
		lean.prove = async () => ({ ...proveResult(false), detail: 'line 9: simp made no progress' });
		const seen: (string[] | undefined)[] = [];
		const models = scriptedAuthoring({
			proveStatement: async ({ errors }) => (seen.push(errors), 'simp')
		});
		const result = await authorStatement({ lean, models }, input);
		expect(result).toMatchObject({ status: 'unavailable', reason: 'no_proof_within_limit' });
		expect(seen).toHaveLength(MAX_PROOF_ROUNDS);
		expect(seen[1]?.[0]).toContain('simp made no progress');
	});

	it('flags a statement that trivial automation closes, unless the lecturer meant it', async () => {
		const lean = fakeLean();
		lean.probe = async () => ({
			...base,
			probes: [{ kind: 'trivial', tactic: 'omega', closed: true, messages: [] }]
		});
		const flagged = await authorStatement({ lean, models: scriptedAuthoring() }, input);
		expect(flagged.checks.flags).toEqual(['closed_by_automation']);
		const meant = await authorStatement(
			{ lean, models: scriptedAuthoring() },
			{ ...input, meantTrivial: true }
		);
		expect(meant.checks.flags).toEqual([]);
	});

	it('flags contradictory hypotheses always', async () => {
		const lean = fakeLean();
		lean.probe = async () => ({
			...base,
			probes: [{ kind: 'contradiction', tactic: 'omega', closed: true, messages: [] }]
		});
		const result = await authorStatement(
			{ lean, models: scriptedAuthoring() },
			{ ...input, meantTrivial: true }
		);
		expect(result).toMatchObject({ status: 'verified', reason: 'flagged' });
		expect(result.checks.flags).toEqual(['hypotheses_contradictory']);
	});

	it('lists the differences between the original and the back-translation as a flag', async () => {
		const models = scriptedAuthoring({
			listDifferences: async () => ['Die Ganzzahlen sind nicht genannt.']
		});
		const result = await authorStatement({ lean: fakeLean(), models }, input);
		expect(result.checks.differences).toHaveLength(1);
		expect(result.checks.flags).toContain('differences_listed');
	});

	it('is unavailable, not an error, when a model fails to answer in shape', async () => {
		const models = scriptedAuthoring({
			backTranslateStatement: async () => {
				throw new ModelFailure('invalid_output');
			}
		});
		const result = await authorStatement({ lean: fakeLean(), models }, input);
		expect(result).toMatchObject({ status: 'unavailable', reason: 'validator_invalid_output' });
	});
});
