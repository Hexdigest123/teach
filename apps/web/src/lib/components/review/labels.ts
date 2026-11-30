import { m } from '#lib/paraglide/messages.js';
import type { FlagKind, FlagStatus } from '@teach/core';
import type { ReviewProblem } from '#lib/server/templates-review/problems.ts';

export const flagKindLabel: Record<FlagKind, () => string> = {
	wrong_answer: () => m.review_kind_wrong_answer(),
	ambiguous: () => m.review_kind_ambiguous(),
	off_topic: () => m.review_kind_off_topic(),
	verdict_appeal: () => m.review_kind_verdict_appeal(),
	other: () => m.review_kind_other()
};

export const flagStatusLabel: Record<FlagStatus, () => string> = {
	open: () => m.review_flag_open(),
	accepted: () => m.review_flag_accepted(),
	dismissed: () => m.review_flag_dismissed()
};

export const reviewProblemText: Record<ReviewProblem, () => string> = {
	not_found: () => m.review_refusal_not_found(),
	nothing_clean: () => m.review_refusal_nothing_clean(),
	sample_open: () => m.review_refusal_sample_open(),
	sample_failed: () => m.review_refusal_sample_failed(),
	sample_invalid: () => m.review_refusal_sample_invalid(),
	applied: () => m.review_refusal_applied(),
	not_in_sample: () => m.review_refusal_not_in_sample(),
	wrong_status: () => m.review_refusal_wrong_status(),
	already_resolved: () => m.review_refusal_already_resolved(),
	outcome_missing: () => m.review_refusal_outcome_missing(),
	invalid: () => m.review_refusal_invalid()
};
