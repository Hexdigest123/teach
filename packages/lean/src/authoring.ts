import { LeanRefusedError, type LeanClient } from './client';
import { ModelFailure, type AuthoringModels, type Locale } from './models';
import type { LeanEngine, LeanStatement } from './protocol';

/** Rounds of A2 (the statement must elaborate) and A3 (compile and repair) before the template is unavailable. */
export const MAX_STATEMENT_ROUNDS = 3;
export const MAX_PROOF_ROUNDS = 5;

export type FormalStatus = 'verified' | 'unavailable';

export interface AuthoringChecks {
	schema_version: 1;
	/** A2 */
	elaborates: boolean;
	/** A3 */
	proved: boolean;
	/** A4: trivial automation that closed the statement. Flags the statement unless it is meant to be trivial. */
	closedByAutomation: string[];
	/** A4: automation that derived a contradiction from the hypotheses. Always flags. */
	contradictory: string[];
	/** A5 */
	differences: string[];
	flags: string[];
	statementRounds: number;
	proofRounds: number;
}

export interface AuthoringResult {
	/** `verified` means A1 to A5 passed and a human must still approve (A6). */
	status: FormalStatus;
	/** Why it is unavailable: the failing step as a stable word. */
	reason: string;
	statement: LeanStatement | null;
	referenceProof: string | null;
	backTranslationMd: string | null;
	checks: AuthoringChecks;
	engine: LeanEngine | null;
}

export interface AuthoringInput {
	statementMd: string;
	referenceProofMd: string | null;
	locale?: Locale;
	/** The lecturer says the statement is trivial on purpose, so that A4 does not flag it. */
	meantTrivial?: boolean;
}

export interface AuthoringDeps {
	lean: LeanClient;
	models: AuthoringModels;
}

const messagesOf = (result: {
	messages?: { severity: string; text: string }[];
	global?: { text: string }[];
}) =>
	[...(result.global ?? []), ...(result.messages ?? [])]
		.filter((m) => !('severity' in m) || m.severity === 'error')
		.map((m) => m.text.slice(0, 400));

/** Authoring steps A1 to A5. A6, the approval of a person, is the review screen. Throws only when the service is unreachable. */
export async function authorStatement(
	deps: AuthoringDeps,
	input: AuthoringInput
): Promise<AuthoringResult> {
	const { lean, models } = deps;
	const locale = input.locale ?? 'de';
	const checks: AuthoringChecks = {
		schema_version: 1,
		elaborates: false,
		proved: false,
		closedByAutomation: [],
		contradictory: [],
		differences: [],
		flags: [],
		statementRounds: 0,
		proofRounds: 0
	};
	let engine: LeanEngine | null = null;
	const unavailable = (
		reason: string,
		statement: LeanStatement | null = null,
		proof: string | null = null
	): AuthoringResult => ({
		status: 'unavailable',
		reason,
		statement,
		referenceProof: proof,
		backTranslationMd: null,
		checks,
		engine
	});

	// A1 and A2
	let statement: LeanStatement | null = null;
	let errors: string[] = [];
	for (let round = 1; round <= MAX_STATEMENT_ROUNDS && !checks.elaborates; round += 1) {
		checks.statementRounds = round;
		try {
			statement = await models.formaliseStatement({
				statementMd: input.statementMd,
				locale,
				errors
			});
			const elaborated = await lean.elaborate(statement);
			engine = elaborated.engine;
			if (elaborated.status !== 'done') return unavailable(`lean_${elaborated.status}`, statement);
			checks.elaborates = elaborated.ok;
			errors = messagesOf(elaborated);
		} catch (error) {
			if (error instanceof LeanRefusedError) {
				errors = [`refused: ${error.code}`];
				continue;
			}
			if (error instanceof ModelFailure)
				return unavailable(`formaliser_${error.reason}`, statement);
			throw error;
		}
	}
	if (!statement || !checks.elaborates)
		return unavailable('statement_does_not_elaborate', statement);

	// A3
	let proof: string | null = null;
	errors = [];
	for (let round = 1; round <= MAX_PROOF_ROUNDS && !checks.proved; round += 1) {
		checks.proofRounds = round;
		try {
			const attempt: string = await models.proveStatement({
				statement,
				referenceProofMd: input.referenceProofMd,
				previousProof: proof ?? undefined,
				errors
			});
			proof = attempt;
			const result = await lean.prove(statement, attempt);
			engine = result.engine;
			checks.proved = result.accepted;
			errors = result.accepted ? [] : [result.detail ?? result.reason, ...messagesOf(result)];
		} catch (error) {
			if (error instanceof LeanRefusedError) {
				errors = [`refused: ${error.code}`];
				continue;
			}
			if (error instanceof ModelFailure)
				return unavailable(`formaliser_${error.reason}`, statement, proof);
			throw error;
		}
	}
	if (!checks.proved) return unavailable('no_proof_within_limit', statement, proof);

	// A4
	const probed = await lean.probe(statement);
	engine = probed.engine;
	checks.closedByAutomation = probed.probes
		.filter((p) => p.kind === 'trivial' && p.closed === true)
		.map((p) => p.tactic);
	checks.contradictory = probed.probes
		.filter((p) => p.kind === 'contradiction' && p.closed === true)
		.map((p) => p.tactic);
	if (checks.closedByAutomation.length > 0 && !input.meantTrivial)
		checks.flags.push('closed_by_automation');
	if (checks.contradictory.length > 0) checks.flags.push('hypotheses_contradictory');

	// A5
	let backTranslationMd: string;
	try {
		backTranslationMd = await models.backTranslateStatement({ statement, locale });
		checks.differences = await models.listDifferences({
			statementMd: input.statementMd,
			backTranslationMd,
			locale
		});
	} catch (error) {
		if (error instanceof ModelFailure) {
			return unavailable(`validator_${error.reason}`, statement, proof);
		}
		throw error;
	}
	if (checks.differences.length > 0) checks.flags.push('differences_listed');

	return {
		status: 'verified',
		reason: checks.flags.length > 0 ? 'flagged' : 'ok',
		statement,
		referenceProof: proof,
		backTranslationMd,
		checks,
		engine
	};
}
