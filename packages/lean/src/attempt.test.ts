/* eslint-disable @typescript-eslint/require-await -- stand-ins for async ports answer at once */
import { describe, expect, it } from 'vitest';
import { LeanRefusedError, LeanUnavailableError, type LeanClient } from './client';
import { checkProof, engineVersion } from './attempt';
import { engine, fakeLean, proveResult, scriptedModels, statement } from './testing';

const answer = 'Aus h folgt 2x=6. Also x=3. Fertig.';
const quotes = ['Aus h folgt 2x=6.', 'Also x=3.'];

function run(
	leanScript: Parameters<typeof fakeLean>[0],
	models: Parameters<typeof scriptedModels>[0],
	lean: LeanClient = fakeLean(leanScript)
) {
	const scripted = scriptedModels(models);
	return checkProof({ lean, models: scripted }, { statement, answer }).then((result) => ({
		result,
		models: scripted,
		lean
	}));
}

describe('checkProof', () => {
	it('is correct only when every step is verified and the assembled proof passes', async () => {
		const { result, lean } = await run({}, { quotes, translate: () => ({}) });
		expect(result).toMatchObject({
			outcome: 'correct',
			reason: 'comparator_accepted',
			firstErrorStep: null
		});
		expect(result.steps.map((s) => s.status)).toEqual(['verified', 'verified']);
		expect((lean as ReturnType<typeof fakeLean>).calls).toContain('assemble');
	});

	it('is inconclusive when the comparator rejects the assembled proof, however good every step looked', async () => {
		const { result } = await run(
			{ assemble: proveResult(false, 'axiom') },
			{ quotes, translate: () => ({}) }
		);
		expect(result).toMatchObject({ outcome: 'inconclusive', reason: 'comparator_axiom' });
	});

	it('is incorrect with the first false step when a step is refuted after the audit said same', async () => {
		const { result } = await run(
			{
				claim: (c) => (c === 'claim 2' ? 'failed' : 'closed'),
				refuted: (c, t) => c === 'claim 2' && t === 'omega'
			},
			{ quotes, translate: () => ({}) }
		);
		expect(result).toMatchObject({ outcome: 'incorrect', firstErrorStep: 2 });
		expect(result.steps[1]).toMatchObject({ status: 'false', reason: 'refuted' });
	});

	it('does not call a step false when the audit found it different from what the learner wrote', async () => {
		const { result } = await run(
			{ claim: (c) => (c === 'claim 2' ? 'failed' : 'closed'), refuted: () => true },
			{ quotes, translate: () => ({}), label: (i) => (i === 2 ? 'stronger' : 'same') }
		);
		expect(result.outcome).toBe('inconclusive');
		expect(result.steps[1]).toMatchObject({ status: 'not_checkable', reason: 'audit_stronger' });
	});

	it('does not call a closed step verified when the audit says weaker', async () => {
		const { result } = await run({}, { quotes, translate: () => ({}), label: () => 'weaker' });
		expect(result.outcome).toBe('inconclusive');
		expect(result.steps.every((s) => s.status === 'not_checkable')).toBe(true);
	});

	it('is partial, not a pass, when a gap is the only problem', async () => {
		const { result } = await run(
			{},
			{ quotes, translate: (i) => (i === 2 ? { tactic: null, gapReason: 'missing_lemma' } : {}) }
		);
		expect(result).toMatchObject({ outcome: 'partial', reason: 'gap' });
		expect(result.steps[1]).toMatchObject({ status: 'gap', reason: 'missing_lemma' });
	});

	it('makes a gap of every fact the learner did not cite, instead of letting the proof go through', async () => {
		const { result } = await run(
			{},
			{ quotes, translate: (i) => (i === 2 ? { tactic: 'simp', facts: ['Nat.add_comm'] } : {}) }
		);
		expect(result.outcome).toBe('partial');
		expect(result.steps[1]).toMatchObject({ status: 'gap', reason: 'uncited_fact' });
	});

	it('a false step wins over a gap', async () => {
		const { result } = await run(
			{ claim: (c) => (c === 'claim 1' ? 'failed' : 'closed'), refuted: (c) => c === 'claim 1' },
			{ quotes, translate: (i) => (i === 2 ? { tactic: null, gapReason: 'g' } : {}) }
		);
		expect(result).toMatchObject({ outcome: 'incorrect', firstErrorStep: 1 });
	});

	it('does not accept a refutation that rests on an unverified earlier step', async () => {
		const { result } = await run(
			{ claim: (c) => (c === 'claim 2' ? 'failed' : 'closed'), refuted: () => true },
			{ quotes, translate: (i) => (i === 1 ? { tactic: null, gapReason: 'g' } : {}) }
		);
		expect(result.steps[1]).toMatchObject({
			status: 'not_checkable',
			reason: 'refuted_after_unverified_step'
		});
		expect(result.outcome).toBe('partial');
	});

	it('a true step proved only by the formaliser is not a verified step', async () => {
		const { result } = await run(
			{ claim: (c) => (c === 'claim 2' ? 'failed' : 'closed'), stepProof: () => true },
			{ quotes, translate: () => ({}), proveStep: () => 'omega' }
		);
		expect(result.steps[1]).toMatchObject({ status: 'proved_unjustified' });
		expect(result.outcome).toBe('inconclusive');
	});

	it('an undecided step is not checkable and the attempt inconclusive', async () => {
		const { result } = await run(
			{ claim: (c) => (c === 'claim 2' ? 'failed' : 'closed') },
			{ quotes, translate: () => ({}) }
		);
		expect(result.steps[1]).toMatchObject({ status: 'not_checkable', reason: 'undecided' });
		expect(result.outcome).toBe('inconclusive');
	});

	it('repairs an ill-formed claim at most twice and never repairs a failing justification', async () => {
		let repairs = 0;
		const { result, lean } = await run(
			{ claim: (c) => (c === 'claim 1' ? 'closed' : 'elab_error') },
			{ quotes, translate: () => ({}), repair: () => `repaired ${++repairs}` }
		);
		expect(repairs).toBe(2);
		expect(result.steps[1]).toMatchObject({
			status: 'not_checkable',
			reason: 'elab_error',
			repairs: 2
		});
		expect((lean as ReturnType<typeof fakeLean>).calls.filter((c) => c === 'claims')).toHaveLength(
			3
		);
		expect((lean as ReturnType<typeof fakeLean>).calls.some((c) => c.startsWith('proveStep'))).toBe(
			false
		);
	});

	it('a repaired claim is audited like any other, so a drifting repair is caught', async () => {
		let healed = false;
		const { result } = await run(
			{ claim: (c) => (c === 'claim 2' && !healed ? 'elab_error' : 'closed') },
			{
				quotes,
				translate: () => ({}),
				repair: () => ((healed = true), 'something else entirely'),
				label: (i) => (i === 2 ? 'different' : 'same')
			}
		);
		expect(result.steps[1]).toMatchObject({ status: 'not_checkable', reason: 'audit_different' });
	});

	it('ends as inconclusive when a quote is not verbatim, before any model or Lean work', async () => {
		const { result, models, lean } = await run(
			{},
			{ quotes: ['Aus h folgt 2x = 6.'], translate: () => ({}) }
		);
		expect(result).toMatchObject({ outcome: 'inconclusive', reason: 'quote_not_verbatim' });
		expect(models.log).toEqual(['split']);
		expect((lean as ReturnType<typeof fakeLean>).calls).toEqual([]);
	});

	it('ends as inconclusive when the translator returns the wrong number of steps', async () => {
		const scripted = scriptedModels({ quotes, translate: () => ({}) });
		scripted.translate = async () => [];
		const result = await checkProof({ lean: fakeLean(), models: scripted }, { statement, answer });
		expect(result).toMatchObject({ outcome: 'inconclusive', reason: 'step_count_mismatch' });
	});

	it('is inconclusive, never a verdict, when the service refuses a claim as hostile', async () => {
		const lean = fakeLean();
		lean.claims = async () => {
			throw new LeanRefusedError('claim_scan', 'refused', [
				{ code: 'forbidden_word', detail: 'x', line: 0 }
			]);
		};
		const { result } = await run({}, { quotes, translate: () => ({}) }, lean);
		expect(result).toMatchObject({
			outcome: 'inconclusive',
			reason: 'translation_refused_claim_scan'
		});
	});

	it('is inconclusive when Lean timed out', async () => {
		const lean = fakeLean();
		const original = lean.claims.bind(lean);
		lean.claims = async (...args) => ({ ...(await original(...args)), status: 'timeout' });
		const { result } = await run({}, { quotes, translate: () => ({}) }, lean);
		expect(result).toMatchObject({ outcome: 'inconclusive', reason: 'lean_timeout' });
	});

	it('lets an unreachable service surface, so that the job runs again', async () => {
		const lean = fakeLean();
		lean.claims = async () => {
			throw new LeanUnavailableError('network', 'down');
		};
		await expect(run({}, { quotes, translate: () => ({}) }, lean)).rejects.toBeInstanceOf(
			LeanUnavailableError
		);
	});
});

describe('engineVersion', () => {
	it('names protocol, Lean, Mathlib and a fake kernel', () => {
		expect(engineVersion(engine)).toBe('lean-protocol@1/lean 4.36.0/mathlib abcdef012345');
		expect(engineVersion({ ...engine, kernel: 'fake' })).toMatch(/\/fake$/);
		expect(engineVersion(null)).toBe('lean-protocol@1');
	});
});
