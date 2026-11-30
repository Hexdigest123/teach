import { and, eq, like } from 'drizzle-orm';
import type { Executor } from '../client';
import { attempt, jobRun } from '../schema';
import {
	addVerdict,
	type Attempt,
	type NewVerdict,
	type ResolveOptions,
	type Verdict
} from './attempt';
import { resolveAttemptAndUpdateState } from './skill-state';

export interface SettledAttempt {
	attempt: Attempt;
	/** The verdict this call wrote; null when the attempt had an outcome already. */
	verdict: Verdict | null;
}

/**
 * Writes the verdict of a check, resolves the attempt and brings the state of its skill up to
 * date, in one transaction under a lock on the attempt. An attempt that has an outcome already is returned as it is and nothing is written:
 * the check of a request and the check of the worker may both finish, and only the first counts.
 */
export async function settleAttempt(
	db: Executor,
	attemptId: string,
	input: Omit<NewVerdict, 'attemptId'>,
	options: ResolveOptions = {}
): Promise<SettledAttempt> {
	return db.transaction(async (tx) => {
		const [current] = await tx
			.select()
			.from(attempt)
			.where(eq(attempt.id, attemptId))
			.for('update')
			.limit(1);
		if (!current) throw new Error('attempt not found');
		if (current.outcome !== 'pending') return { attempt: current, verdict: null };
		const verdict = await addVerdict(tx, { ...input, attemptId });
		// The outcome and the state of the skill are written together: what the learner knows is a
		// function of the log, and the log has this attempt in it from now on.
		const resolved = await resolveAttemptAndUpdateState(tx, attemptId, {
			...(options.correction === undefined ? {} : { correction: options.correction })
		});
		return { attempt: resolved.attempt, verdict };
	});
}

/** The attempt of a session at an item: at most one in check mode. */
export async function findSessionItemAttempt(
	db: Executor,
	studySessionId: string,
	itemId: string
): Promise<Attempt | undefined> {
	const [row] = await db
		.select()
		.from(attempt)
		.where(and(eq(attempt.studySessionId, studySessionId), eq(attempt.itemId, itemId)))
		.limit(1);
	return row;
}

export type ExplanationJobState = 'none' | 'active' | 'succeeded' | 'failed';

/**
 * Where the explanation of an attempt stands (jobs of kind `explain.*`): never asked for, queued
 * or running, done, or failed. The player shows a placeholder only for an explanation that is
 * on its way, and asks for one only when none was ever asked for.
 */
export async function explanationJobState(
	db: Executor,
	attemptId: string
): Promise<ExplanationJobState> {
	const rows = await db
		.select({ status: jobRun.status })
		.from(jobRun)
		.where(and(eq(jobRun.entityId, attemptId), like(jobRun.kind, 'explain.%')));
	if (rows.length === 0) return 'none';
	if (rows.some((row) => row.status === 'queued' || row.status === 'running')) return 'active';
	return rows.some((row) => row.status === 'succeeded') ? 'succeeded' : 'failed';
}
