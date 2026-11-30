import {
	findAttempt,
	findServerItem,
	settleAttempt,
	type Attempt,
	type Db,
	type Tx
} from '@teach/db';
import { VerifierSpecError, VerifierUnavailableError } from './client';
import {
	AnswerShapeError,
	checkAnswer,
	inlineBudget,
	verdictFromCheck,
	type CheckBudget,
	type CheckDeps,
	type VerdictFields
} from './check-answer';

/** The answer of an attempt as the answer route stores it: `{ schema_version: 1, value }`, or `{ skipped: true }`. */
export interface StoredAnswer {
	schema_version: 1;
	value?: unknown;
	/** What the person saw in their own input: latex lines, text, chosen labels. Never read by a checker. */
	display?: unknown;
	skipped?: true;
}

export const skipVerdict: VerdictFields = {
	source: 'key',
	outcome: 'incorrect',
	score: 0,
	detail: { schema_version: 1, reason: 'skipped', message: null, primitive: 'skip', details: {} },
	engineVersion: 'skip-1'
};

const inconclusiveFields = (
	reason: string,
	message: string,
	source: VerdictFields['source']
): VerdictFields => ({
	source,
	outcome: 'inconclusive',
	score: 0,
	detail: { schema_version: 1, reason, message, primitive: 'check', details: {} },
	engineVersion: 'check-1'
});

/** Reasons that say the check did not get to decide, not that the answer is unreadable. */
const transientReasons = new Set(['timeout', 'busy', 'internal_error', 'resource_limit']);

export type CheckOutcome =
	/** The attempt has an outcome now (this call wrote it, or another one had). */
	| { kind: 'settled'; attempt: Attempt; wrote: boolean }
	/** The check could not finish; try again later. Nothing was written. */
	| { kind: 'retry'; reason: string };

export interface CheckAttemptOptions {
	budget?: CheckBudget;
	/** The last chance: a check that cannot finish is written as inconclusive and never as a failure of the learner. */
	final?: boolean;
}

/**
 * Checks a pending attempt and writes its verdict and outcome. Used by the answer route for the
 * fast path and by the worker for the queued one; whichever finishes first writes, and the
 * other finds the outcome in place. An attempt is never judged wrong for a failure of ours.
 */
export async function checkAttempt(
	db: Db | Tx,
	deps: CheckDeps,
	attemptId: string,
	options: CheckAttemptOptions = {}
): Promise<CheckOutcome> {
	const attempt = await findAttempt(db, attemptId);
	if (!attempt) throw new Error('attempt not found');
	if (attempt.outcome !== 'pending') return { kind: 'settled', attempt, wrote: false };

	const stored = attempt.answer as unknown as StoredAnswer;
	const write = async (fields: VerdictFields): Promise<CheckOutcome> => {
		const settled = await settleAttempt(db, attemptId, fields);
		return { kind: 'settled', attempt: settled.attempt, wrote: settled.verdict !== null };
	};
	if (stored.skipped === true) return write(skipVerdict);

	const item = await findServerItem(db, attempt.itemId);
	if (!item) throw new Error('item not found');
	const final = options.final === true;
	try {
		const result = await checkAnswer(deps, item, stored.value, options.budget ?? inlineBudget);
		const transient =
			result.verdict === 'inconclusive' && transientReasons.has(result.reason ?? '');
		if (transient && !final) return { kind: 'retry', reason: result.reason ?? 'timeout' };
		return write(verdictFromCheck(result));
	} catch (error) {
		if (error instanceof AnswerShapeError) {
			return write(inconclusiveFields('invalid_answer', error.message, 'key'));
		}
		if (error instanceof VerifierSpecError) {
			// An authoring error: waiting does not help.
			return write(
				inconclusiveFields('internal_error', 'The checker of the task is invalid', 'key')
			);
		}
		if (error instanceof VerifierUnavailableError) {
			if (!final) return { kind: 'retry', reason: error.reason };
			return write(inconclusiveFields('internal_error', error.message, 'cas'));
		}
		throw error;
	}
}
