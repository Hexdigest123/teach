import { LeanRefusedError, type LeanClient } from './client';
import { ModelFailure, type AuditLabel, type LeanModels, type Locale } from './models';
import { refuteTactics, type LeanEngine, type LeanStatement } from './protocol';
import {
	normalizeTranslation,
	toClaim,
	TranslationError,
	verifyQuotes,
	type ProtocolStep,
	type QuotedStep
} from './steps';

/** Repair rounds for a claim that does not elaborate (T4). Never to make a justification go through. */
export const MAX_ELABORATION_REPAIRS = 2;
/** Bump when the protocol changes: it is part of every verdict's engine version. */
export const PROTOCOL_VERSION = 1;

export type StepStatus = 'verified' | 'false' | 'proved_unjustified' | 'gap' | 'not_checkable';

export interface StepResult {
	index: number;
	quote: string;
	claim: string;
	tactic: string | null;
	facts: string[];
	status: StepStatus;
	/** The rule or observation behind the status, as a stable word. */
	reason: string;
	audit: AuditLabel | null;
	backTranslation: string | null;
	repairs: number;
}

export type LeanOutcome = 'correct' | 'incorrect' | 'partial' | 'inconclusive';

export interface AttemptResult {
	outcome: LeanOutcome;
	/** From 1; set for `incorrect`. */
	firstErrorStep: number | null;
	reason: string;
	steps: StepResult[];
	engine: LeanEngine | null;
	/** Calls made to the service, for the cost report. */
	leanCalls: number;
}

export interface AttemptDeps {
	lean: LeanClient;
	models: LeanModels;
}

export interface AttemptInput {
	statement: LeanStatement;
	answer: string;
	locale?: Locale;
}

const inconclusive = (
	reason: string,
	steps: StepResult[] = [],
	engine: LeanEngine | null = null,
	leanCalls = 0
): AttemptResult => ({
	outcome: 'inconclusive',
	firstErrorStep: null,
	reason,
	steps,
	engine,
	leanCalls
});

/**
 * Attempt steps T1 to T7 of docs/07. Returns what Lean decided about a learner's free-text
 * proof of an approved statement, or `inconclusive` with the reason. It throws only when the
 * service cannot be reached (`LeanUnavailableError`): the job runs again.
 *
 * Nothing in here lets a model's persuasion count: quotes are substrings, justifications are
 * from a fixed list, facts are cited or earlier steps, a step that is not labelled `same` by
 * the audit is not checkable, and a verdict `correct` needs the assembled proof to pass the
 * comparator of the service.
 */
export async function checkProof(deps: AttemptDeps, input: AttemptInput): Promise<AttemptResult> {
	const { lean, models } = deps;
	const locale = input.locale ?? 'de';
	let calls = 0;
	let engine: LeanEngine | null = null;
	const note = (result: { engine: LeanEngine }) => {
		calls += 1;
		engine = result.engine;
	};

	// T1
	let quoted: QuotedStep[];
	try {
		const verified = verifyQuotes(
			input.answer,
			await models.split({ answer: input.answer, locale })
		);
		if (!verified.ok) return inconclusive(verified.problem);
		quoted = verified.steps;
	} catch (error) {
		if (error instanceof ModelFailure) return inconclusive(`split_${error.reason}`);
		throw error;
	}

	// T2
	let steps: ProtocolStep[];
	try {
		steps = normalizeTranslation(
			quoted,
			await models.translate({ statement: input.statement, steps: quoted })
		);
	} catch (error) {
		if (error instanceof TranslationError) return inconclusive(error.reason);
		if (error instanceof ModelFailure) return inconclusive(`translate_${error.reason}`);
		throw error;
	}

	const results = new Map<number, StepResult>(
		steps.map((step) => [
			step.index,
			{
				index: step.index,
				quote: step.quote,
				claim: step.claim,
				tactic: step.tactic,
				facts: step.facts,
				status: 'not_checkable',
				reason: 'not_run',
				audit: null,
				backTranslation: null,
				repairs: 0
			}
		])
	);
	const ordered = () => steps.map((step) => results.get(step.index) as StepResult);
	const claimsOf = () => steps.map(toClaim);
	const refused = (error: LeanRefusedError) =>
		inconclusive(`translation_refused_${error.code}`, ordered(), engine, calls);

	try {
		// T3 and T4
		let run = await lean.claims(input.statement, claimsOf());
		note(run);
		if (run.status !== 'done') return inconclusive(`lean_${run.status}`, ordered(), engine, calls);
		for (let round = 0; round < MAX_ELABORATION_REPAIRS; round += 1) {
			const broken = run.steps.filter((s) => s.status === 'elab_error');
			if (broken.length === 0) break;
			for (const entry of broken) {
				const step = steps.find((s) => s.index === entry.index);
				if (!step) continue;
				const repaired = await models.repairClaim({
					statement: input.statement,
					step: { index: step.index, quote: step.quote },
					claim: step.claim,
					errors: entry.messages.map((m) => m.text)
				});
				const result = results.get(step.index) as StepResult;
				result.repairs += 1;
				if (
					repaired &&
					repaired.trim() !== '' &&
					!repaired.includes('\n') &&
					!repaired.includes(':=')
				) {
					step.claim = repaired.trim();
					result.claim = step.claim;
				}
			}
			run = await lean.claims(input.statement, claimsOf());
			note(run);
			if (run.status !== 'done')
				return inconclusive(`lean_${run.status}`, ordered(), engine, calls);
		}
		const service = new Map(run.steps.map((s) => [s.index, s]));

		// T5: the validator sees the claims only; a second call compares with the learner's text.
		const audited = steps.filter((s) => {
			const status = service.get(s.index)?.status;
			return status !== 'elab_error' && status !== 'gap' && s.tactic !== null;
		});
		const labels = new Map<number, AuditLabel>();
		const texts = new Map<number, string>();
		if (audited.length > 0) {
			const back = await models.backTranslate({
				claims: audited.map((s) => ({ index: s.index, claim: s.claim })),
				locale
			});
			for (const entry of back) texts.set(entry.index, entry.text);
			const pairs = audited
				.filter((s) => texts.has(s.index))
				.map((s) => ({
					index: s.index,
					learner: s.quote,
					backTranslation: texts.get(s.index) as string
				}));
			const compared = pairs.length > 0 ? await models.compare({ pairs }) : [];
			for (const entry of compared) labels.set(entry.index, entry.label);
		}

		// T6, step by step, in order: whether a refutation counts depends on the steps before it.
		const failed = steps.filter(
			(s) => service.get(s.index)?.status === 'failed' && labels.get(s.index) === 'same'
		);
		const refuted = new Set<number>();
		if (failed.length > 0) {
			for (const tactic of refuteTactics) {
				const pending = failed.filter((s) => !refuted.has(s.index));
				if (pending.length === 0) break;
				const attempt = await lean.claims(input.statement, claimsOf(), { refute: tactic });
				note(attempt);
				for (const entry of attempt.steps) {
					if (entry.status === 'refuted') refuted.add(entry.index);
				}
			}
		}

		for (const step of steps) {
			const result = results.get(step.index) as StepResult;
			const entry = service.get(step.index);
			result.audit = labels.get(step.index) ?? null;
			result.backTranslation = texts.get(step.index) ?? null;
			const earlierReliable = steps
				.filter((s) => s.index < step.index)
				.every((s) => {
					const earlier = results.get(s.index) as StepResult;
					return earlier.status === 'verified' || earlier.status === 'proved_unjustified';
				});
			if (!entry || entry.status === 'unknown') {
				result.reason = 'lean_unknown';
			} else if (entry.status === 'gap') {
				result.status = 'gap';
				result.reason = step.gapReason ?? 'gap';
			} else if (entry.status === 'elab_error') {
				result.reason = 'elab_error';
			} else if (result.audit !== 'same') {
				result.reason = result.audit ? `audit_${result.audit}` : 'audit_missing';
			} else if (entry.status === 'closed') {
				result.status = 'verified';
				result.reason = 'closed';
			} else if (refuted.has(step.index)) {
				if (earlierReliable) {
					result.status = 'false';
					result.reason = 'refuted';
				} else {
					result.reason = 'refuted_after_unverified_step';
				}
			} else if (entry.status === 'failed') {
				const proof = await models.proveStep({
					statement: input.statement,
					steps: claimsOf(),
					index: step.index
				});
				if (proof) {
					const proved = await lean
						.proveStep(input.statement, claimsOf(), step.index, proof)
						.catch((error) => {
							if (error instanceof LeanRefusedError) return null;
							throw error;
						});
					if (proved) note(proved);
					if (proved?.accepted) {
						result.status = 'proved_unjustified';
						result.reason = 'proved_by_formaliser';
						continue;
					}
				}
				result.reason = 'undecided';
			}
		}
	} catch (error) {
		if (error instanceof LeanRefusedError) return refused(error);
		if (error instanceof ModelFailure)
			return inconclusive(`model_${error.reason}`, ordered(), engine, calls);
		throw error;
	}

	// Verdict
	const final = ordered();
	const firstFalse = final.find((s) => s.status === 'false');
	if (firstFalse) {
		return {
			outcome: 'incorrect',
			firstErrorStep: firstFalse.index,
			reason: 'false_step',
			steps: final,
			engine,
			leanCalls: calls
		};
	}
	if (final.every((s) => s.status === 'verified')) {
		// T7: the assembled proof against the approved statement.
		try {
			const assembled = await lean.assemble(input.statement, claimsOf());
			note(assembled);
			if (assembled.accepted) {
				return {
					outcome: 'correct',
					firstErrorStep: null,
					reason: 'comparator_accepted',
					steps: final,
					engine,
					leanCalls: calls
				};
			}
			return inconclusive(`comparator_${assembled.reason}`, final, engine, calls);
		} catch (error) {
			if (error instanceof LeanRefusedError) return refused(error);
			throw error;
		}
	}
	if (final.some((s) => s.status === 'gap')) {
		return {
			outcome: 'partial',
			firstErrorStep: null,
			reason: 'gap',
			steps: final,
			engine,
			leanCalls: calls
		};
	}
	return inconclusive('steps_not_decided', final, engine, calls);
}

/** The engine version that a stored verdict names: what produced it, so that a rerun can tell. */
export function engineVersion(engine: LeanEngine | null): string {
	if (!engine) return `lean-protocol@${PROTOCOL_VERSION}`;
	return `lean-protocol@${PROTOCOL_VERSION}/lean ${engine.lean}/mathlib ${engine.mathlib.slice(0, 12)}${engine.kernel === 'fake' ? '/fake' : ''}`;
}
