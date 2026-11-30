import { tacticFacts, type LeanClaim } from './protocol';
import type { SplitStep, TranslatedStep } from './models';

export const MAX_STEPS = 40;
export const MAX_CLAIM_CHARS = 2000;

export interface QuotedStep {
	index: number;
	quote: string;
}

export type SplitProblem =
	'no_steps' | 'too_many_steps' | 'quote_not_verbatim' | 'quote_empty' | 'quote_repeated';

/**
 * T1, checked by code: every quote is a substring of what the learner wrote, exactly. A step
 * without a verbatim quote is not a step of the learner's. Nothing is trimmed away to make a
 * quote fit and nothing is searched approximately.
 */
export function verifyQuotes(
	answer: string,
	split: SplitStep[]
): { ok: true; steps: QuotedStep[] } | { ok: false; problem: SplitProblem; index?: number } {
	if (split.length === 0) return { ok: false, problem: 'no_steps' };
	if (split.length > MAX_STEPS) return { ok: false, problem: 'too_many_steps' };
	const seen = new Set<string>();
	for (const [position, step] of split.entries()) {
		if (step.quote.trim() === '') return { ok: false, problem: 'quote_empty', index: position + 1 };
		if (!answer.includes(step.quote)) {
			return { ok: false, problem: 'quote_not_verbatim', index: position + 1 };
		}
		if (seen.has(step.quote)) return { ok: false, problem: 'quote_repeated', index: position + 1 };
		seen.add(step.quote);
	}
	return {
		ok: true,
		steps: split.map((step, position) => ({ index: position + 1, quote: step.quote }))
	};
}

export interface ProtocolStep extends LeanClaim {
	index: number;
	quote: string;
	/** Why the step is a gap: the translator's reason, or the rule of the protocol that made it one. */
	gapReason: string | null;
}

const STEP_REFERENCE = /^step_(\d+)$/;

/** A fact name must be written in the quote, or be an earlier step of the proof. */
function citedByLearner(fact: string, quote: string): boolean {
	const escaped = fact.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return new RegExp(`(^|[^A-Za-z0-9_.'])${escaped}($|[^A-Za-z0-9_'])`).test(quote);
}

export class TranslationError extends Error {
	readonly reason: string;
	constructor(reason: string) {
		super(reason);
		this.name = 'TranslationError';
		this.reason = reason;
	}
}

/**
 * T2, enforced: a translator may not repair the learner's argument. What the translator
 * returns is reduced to the three things the protocol allows and nothing else:
 *
 * 1. a claim with a justification from the fixed list of automation tactics, with the facts
 *    of earlier steps and of lemmas the learner named in the quote;
 * 2. a gap, when the translator needed something the learner did not write;
 * 3. nothing: a count that does not match the steps ends the attempt.
 *
 * A justification that breaks the rules is not repaired: the step becomes a gap with the
 * rule as its reason. The model's text never decides anything by being persuasive.
 */
export function normalizeTranslation(
	quoted: QuotedStep[],
	translated: TranslatedStep[]
): ProtocolStep[] {
	if (translated.length !== quoted.length) throw new TranslationError('step_count_mismatch');
	const byIndex = new Map(translated.map((step) => [step.index, step]));
	if (byIndex.size !== translated.length) throw new TranslationError('step_index_repeated');
	return quoted.map((source) => {
		const step = byIndex.get(source.index);
		if (!step) throw new TranslationError('step_index_missing');
		const base = { index: source.index, quote: source.quote };
		const gap = (reason: string): ProtocolStep => ({
			...base,
			claim: step.claim && isOneLine(step.claim) ? step.claim.trim() : 'True',
			tactic: null,
			facts: [],
			gapReason: reason
		});
		if (step.claim === null || step.tactic === null) return gap(step.gapReason ?? 'unspecified');
		if (!isOneLine(step.claim)) return gap('invalid_claim');
		const arity = tacticFacts[step.tactic];
		if (arity === 'none' && step.facts.length > 0) return gap('invalid_justification');
		if (arity === 'one' && step.facts.length !== 1) return gap('invalid_justification');
		for (const fact of step.facts) {
			const reference = STEP_REFERENCE.exec(fact);
			if (reference) {
				if (Number(reference[1]) >= source.index) return gap('uncited_fact');
			} else if (!citedByLearner(fact, source.quote)) {
				return gap('uncited_fact');
			}
		}
		return {
			...base,
			claim: step.claim.trim(),
			tactic: step.tactic,
			facts: step.facts,
			gapReason: null
		};
	});
}

function isOneLine(claim: string): boolean {
	return (
		claim.trim() !== '' &&
		claim.length <= MAX_CLAIM_CHARS &&
		!claim.includes('\n') &&
		!claim.includes(':=')
	);
}

export const toClaim = (step: ProtocolStep): LeanClaim => ({
	claim: step.claim,
	tactic: step.tactic,
	facts: step.facts
});
