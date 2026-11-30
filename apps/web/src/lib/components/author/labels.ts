import { m } from '#lib/paraglide/messages.js';
import type {
	AnswerType,
	GateId,
	GateStatus,
	ItemStatus,
	SkillKind,
	SkillStatus,
	TargetLevel,
	TemplatePurpose,
	TemplateStatus
} from '@teach/core';

export const answerTypeLabel: Record<AnswerType, () => string> = {
	math: () => m.author_type_math(),
	matrix: () => m.author_type_matrix(),
	set: () => m.author_type_set(),
	steps: () => m.author_type_steps(),
	choice: () => m.author_type_choice(),
	ordering: () => m.author_type_ordering(),
	gaps: () => m.author_type_gaps(),
	code: () => m.author_type_code(),
	proof: () => m.author_type_proof()
};

export const templateStatusLabel: Record<TemplateStatus, () => string> = {
	draft: () => m.author_status_draft(),
	validated: () => m.author_status_validated(),
	rejected: () => m.author_status_rejected(),
	approved: () => m.author_status_approved(),
	suspended: () => m.author_status_suspended(),
	retired: () => m.author_status_retired()
};

export const itemStatusLabel: Record<ItemStatus, () => string> = {
	draft: () => m.author_status_draft(),
	active: () => m.author_status_active(),
	suspended: () => m.author_status_suspended(),
	retired: () => m.author_status_retired()
};

export const skillStatusLabel: Record<SkillStatus, () => string> = {
	draft: () => m.author_status_draft(),
	approved: () => m.author_status_approved(),
	retired: () => m.author_status_retired()
};

export const skillKindLabel: Record<SkillKind, () => string> = {
	procedural: () => m.author_kind_procedural(),
	conceptual: () => m.author_kind_conceptual(),
	proof: () => m.author_kind_proof()
};

export const levelLabel: Record<TargetLevel, () => string> = {
	recall: () => m.author_level_recall(),
	apply: () => m.author_level_apply(),
	analyse: () => m.author_level_analyse()
};

export const purposeLabel: Record<TemplatePurpose, () => string> = {
	probe: () => m.author_purpose_probe(),
	worked_example: () => m.author_purpose_worked_example(),
	practice: () => m.author_purpose_practice(),
	check: () => m.author_purpose_check()
};

export const gateTitle: Record<GateId, () => string> = {
	G1: () => m.author_gate_g1(),
	G2: () => m.author_gate_g2(),
	G3: () => m.factory_gate_g3(),
	G4: () => m.author_gate_g4(),
	G5: () => m.author_gate_g5(),
	G6: () => m.factory_gate_g6(),
	G7: () => m.factory_gate_g7(),
	G8: () => m.factory_gate_g8()
};

export const gateStatusLabel: Record<GateStatus, () => string> = {
	passed: () => m.author_gate_passed(),
	failed: () => m.author_gate_failed(),
	skipped: () => m.author_gate_skipped(),
	error: () => m.author_gate_error(),
	warning: () => m.factory_gate_warning()
};

/** Why a gate did not run, when it is not because an earlier gate did not pass. */
export const skipReasonLabel: Record<string, () => string> = {
	'no origin task with a solution': () => m.factory_skip_no_origin(),
	'no validator model': () => m.factory_skip_no_model()
};

export const reportLabel: Record<string, () => string> = {
	passed: () => m.author_report_passed(),
	failed: () => m.author_report_failed(),
	error: () => m.author_report_error()
};

/** The words for the failure codes of the gates. A code that is not here is shown as the gate wrote it. */
export const failureTitle: Record<string, () => string> = {
	prompt_empty: () => m.author_failure_prompt_empty(),
	param_schema_missing: () => m.author_failure_param_schema_missing(),
	param_schema_invalid: () => m.author_failure_param_schema_invalid(),
	placeholder_unknown: () => m.author_failure_placeholder_unknown(),
	generator_missing: () => m.author_failure_generator_missing(),
	generator_entry: () => m.author_failure_generator_entry(),
	solver_missing: () => m.author_failure_solver_missing(),
	solver_entry: () => m.author_failure_solver_entry(),
	checker_missing: () => m.author_failure_checker_missing(),
	checker_invalid: () => m.author_failure_checker_invalid(),
	checker_answer_type: () => m.author_failure_checker_answer_type(),
	distractors_invalid: () => m.author_failure_distractors_invalid(),
	distractor_invalid: () => m.author_failure_distractor_invalid(),
	expected_seconds: () => m.author_failure_expected_seconds(),
	load_error: () => m.author_failure_load_error(),
	run_error: () => m.author_failure_run_error(),
	timeout: () => m.author_failure_timeout(),
	params_mismatch: () => m.author_failure_params_mismatch(),
	param_type: () => m.author_failure_param_type(),
	answer_shape: () => m.author_failure_answer_shape(),
	distractor_error: () => m.author_failure_distractor_error(),
	not_deterministic: () => m.author_failure_not_deterministic(),
	checker_unresolved: () => m.author_failure_checker_unresolved(),
	checker_invalid_resolved: () => m.author_failure_checker_invalid_resolved(),
	solver_answer_rejected: () => m.author_failure_solver_answer_rejected(),
	equivalent_form_rejected: () => m.author_failure_equivalent_form_rejected(),
	perturbation_accepted: () => m.author_failure_perturbation_accepted(),
	distractor_accepted: () => m.author_failure_distractor_accepted(),
	distractor_undecided: () => m.author_failure_distractor_undecided(),
	service_unavailable: () => m.author_failure_service_unavailable(),
	origin_mismatch: () => m.factory_failure_origin_mismatch(),
	origin_load_error: () => m.factory_failure_origin_load_error(),
	origin_run_error: () => m.factory_failure_origin_run_error(),
	origin_answer_shape: () => m.factory_failure_origin_answer_shape(),
	blind_no_answer: () => m.factory_failure_blind_no_answer(),
	blind_answer_shape: () => m.factory_failure_blind_answer_shape(),
	blind_answer_rejected: () => m.factory_failure_blind_answer_rejected(),
	text_unresolved: () => m.factory_failure_text_unresolved(),
	text_reveals_answer: () => m.factory_failure_text_reveals_answer(),
	text_ambiguous: () => m.factory_failure_text_ambiguous(),
	text_notation: () => m.factory_failure_text_notation(),
	text_missing_reference: () => m.factory_failure_text_missing_reference(),
	near_duplicate: () => m.factory_failure_near_duplicate()
};
