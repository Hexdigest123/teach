import type { ClaimTactic, LeanClaim, LeanStatement } from './protocol';

/**
 * What the protocol asks of the models. The worker implements this with the gateway and the
 * prompts of `@teach/prompts`; the tests implement it with scripts. Every answer is data
 * that code checks again: a model proposes, it never decides. The roles are `validator` for
 * `split`, `backTranslate` and `compare`, and `formaliser` for `translate`, `repairClaim`,
 * `proveStep` and everything of the authoring protocol.
 */
export type Locale = 'de' | 'en';

export interface SplitStep {
	/** Verbatim from the learner's text; code checks it. */
	quote: string;
}

/** What the translator returns for one step. A gap is a claim the learner did not make. */
export interface TranslatedStep {
	index: number;
	claim: string | null;
	tactic: ClaimTactic | null;
	facts: string[];
	gapReason: string | null;
}

export type AuditLabel = 'same' | 'weaker' | 'stronger' | 'different';
export const auditLabels: readonly AuditLabel[] = ['same', 'weaker', 'stronger', 'different'];

export interface LeanModels {
	/** T1 */
	split(input: { answer: string; locale: Locale }): Promise<SplitStep[]>;
	/** T2 */
	translate(input: {
		statement: LeanStatement;
		steps: { index: number; quote: string }[];
	}): Promise<TranslatedStep[]>;
	/** T4: a new claim text for a claim that did not elaborate. The justification stays. */
	repairClaim(input: {
		statement: LeanStatement;
		step: { index: number; quote: string };
		claim: string;
		errors: string[];
	}): Promise<string | null>;
	/** T5: sees the claims only, never the learner's text. */
	backTranslate(input: {
		claims: { index: number; claim: string }[];
		locale: Locale;
	}): Promise<{ index: number; text: string }[]>;
	/** T5: compares each learner step with the back-translation of its claim. */
	compare(input: {
		pairs: { index: number; learner: string; backTranslation: string }[];
	}): Promise<{ index: number; label: AuditLabel }[]>;
	/** T6: a tactic proof of one claim, written by the formaliser. */
	proveStep(input: {
		statement: LeanStatement;
		steps: LeanClaim[];
		index: number;
	}): Promise<string | null>;
}

/** A model that cannot answer in the shape asked for. It ends the attempt as inconclusive. */
export class ModelFailure extends Error {
	readonly reason: string;
	constructor(reason: string, message?: string) {
		super(message ?? reason);
		this.name = 'ModelFailure';
		this.reason = reason;
	}
}

/** What authoring a formal statement (A1 to A5) asks of the models. Roles: `formaliser`, and `validator` for the back-translation. */
export interface AuthoringModels {
	/** A1: the statement in Lean with minimal imports. `errors` holds what Lean said to the last try. */
	formaliseStatement(input: {
		statementMd: string;
		locale: Locale;
		errors?: string[];
	}): Promise<LeanStatement>;
	/** A3: a tactic proof guided by the lecturer's proof. `errors` holds what Lean said to the last try. */
	proveStatement(input: {
		statement: LeanStatement;
		referenceProofMd: string | null;
		previousProof?: string;
		errors?: string[];
	}): Promise<string>;
	/** A5: sees the Lean statement only, never the original. */
	backTranslateStatement(input: { statement: LeanStatement; locale: Locale }): Promise<string>;
	/** A5: the differences between the original and the back-translation, one sentence each. */
	listDifferences(input: {
		statementMd: string;
		backTranslationMd: string;
		locale: Locale;
	}): Promise<string[]>;
}
