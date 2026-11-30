import { m } from '#lib/paraglide/messages.js';

type Label = () => string;

export const statusLabel: Record<string, Label> = {
	draft: () => m.lean_status_draft(),
	verified: () => m.lean_status_verified(),
	approved: () => m.lean_status_approved(),
	unavailable: () => m.lean_status_unavailable()
};

/** What the stable words of the protocol say. A word nobody has a text for is shown as it is. */
const reasons: Record<string, Label> = {
	statement_does_not_elaborate: () => m.lean_reason_statement_does_not_elaborate(),
	no_proof_within_limit: () => m.lean_reason_no_proof_within_limit(),
	rejected_in_review: () => m.lean_reason_rejected_in_review(),
	lean_timeout: () => m.lean_reason_lean_timeout(),
	lean_crashed: () => m.lean_reason_lean_crashed(),
	lean_output_limit: () => m.lean_reason_lean_output_limit(),
	lean_incomplete: () => m.lean_reason_lean_incomplete(),
	formaliser_invalid_output: () => m.lean_reason_model_failed(),
	formaliser_budget_reached: () => m.lean_reason_budget(),
	validator_invalid_output: () => m.lean_reason_model_failed(),
	validator_budget_reached: () => m.lean_reason_budget()
};
export const reasonLabel = (word: string): string => reasons[word]?.() ?? word;

const flags: Record<string, Label> = {
	closed_by_automation: () => m.lean_flag_closed_by_automation(),
	hypotheses_contradictory: () => m.lean_flag_hypotheses_contradictory(),
	differences_listed: () => m.lean_flag_differences_listed()
};
export const flagLabel = (word: string): string => flags[word]?.() ?? word;
