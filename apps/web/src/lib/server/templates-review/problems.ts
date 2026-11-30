import { fail } from '@sveltejs/kit';

/** A refusal of a review action that the screen has a sentence for. */
export type ReviewProblem =
	| 'not_found'
	| 'nothing_clean'
	| 'sample_open'
	| 'sample_failed'
	| 'sample_invalid'
	| 'applied'
	| 'not_in_sample'
	| 'wrong_status'
	| 'already_resolved'
	| 'outcome_missing'
	| 'invalid';

const statusOf: Record<ReviewProblem, number> = {
	not_found: 404,
	nothing_clean: 409,
	sample_open: 409,
	sample_failed: 409,
	sample_invalid: 409,
	applied: 409,
	not_in_sample: 400,
	wrong_status: 409,
	already_resolved: 409,
	outcome_missing: 400,
	invalid: 400
};

export function refuse(form: string, problem: ReviewProblem) {
	return fail(statusOf[problem], { form, refusal: problem });
}
