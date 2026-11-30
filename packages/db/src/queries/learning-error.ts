export type LearningErrorCode =
	| 'not_found'
	| 'skill_not_in_course'
	| 'two_primary_skills'
	| 'already_answered'
	| 'already_resolved'
	| 'no_verdicts'
	| 'policy_missing'
	| 'has_attempts'
	| 'invalid'
	| 'statement_not_approvable'
	| 'statement_not_rejectable';

/** A refusal of the query layer for a reason that the caller can name. */
export class LearningError extends Error {
	constructor(
		readonly code: LearningErrorCode,
		message: string = code
	) {
		super(message);
		this.name = 'LearningError';
	}
}
