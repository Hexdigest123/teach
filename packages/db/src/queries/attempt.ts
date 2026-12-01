import {
	resolveOutcome,
	singleAnswerModes,
	type AttemptMode,
	type AttemptOutcome,
	type Modality,
	type PolicyParams,
	type Resolution,
	type VerdictOutcome,
	type VerdictSource,
	type VersionedJson
} from '@teach/core';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { attempt, course, feedback, verdict } from '../schema';
import { violatedConstraint } from './errors';
import { LearningError } from './learning-error';
import { getPolicy } from './policy';

export type Attempt = typeof attempt.$inferSelect;
export type Verdict = typeof verdict.$inferSelect;
export type Feedback = typeof feedback.$inferSelect;

export interface NewAttempt {
	userId: string;
	courseId: string;
	itemId: string;
	studySessionId?: string;
	mode: AttemptMode;
	answer: VersionedJson;
	modality: Modality;
	confidence?: number;
	hintRung?: number;
	revealed?: boolean;
	/** The tutor was asked about the item before the answer was sent. */
	tutored?: boolean;
	durationMs?: number;
	/** A validation probe of the diagnosis: kept out of the skill's log. */
	validation?: boolean;
	/** Defaults to the policy of the course. */
	policyVersion?: number;
}

/**
 * Stores an answer as a pending attempt. Where one answer per item is allowed (diagnose, check,
 * mock) a second answer to the same item in the same session is refused as `already_answered`.
 * The database refuses an item or a session of another course, or a session of another learner.
 */
export async function createAttempt(db: Executor, input: NewAttempt): Promise<Attempt> {
	let policyVersion = input.policyVersion;
	if (policyVersion === undefined) {
		const [row] = await db
			.select({ policyVersion: course.policyVersion })
			.from(course)
			.where(eq(course.id, input.courseId))
			.limit(1);
		if (!row) throw new LearningError('not_found', 'course not found');
		policyVersion = row.policyVersion;
	}
	try {
		const [row] = await db
			.insert(attempt)
			.values({ ...input, policyVersion })
			.returning();
		return row!;
	} catch (error) {
		if (violatedConstraint(error) === 'attempt_one_answer_per_item_in_session_idx') {
			throw new LearningError('already_answered', 'the item was already answered in this session');
		}
		throw error;
	}
}

export async function findAttempt(db: Executor, id: string): Promise<Attempt | undefined> {
	const [row] = await db.select().from(attempt).where(eq(attempt.id, id)).limit(1);
	return row;
}

export async function listSessionAttempts(
	db: Executor,
	studySessionId: string
): Promise<Attempt[]> {
	return db
		.select()
		.from(attempt)
		.where(eq(attempt.studySessionId, studySessionId))
		.orderBy(asc(attempt.submittedAt), asc(attempt.id));
}

/** The learner's attempts at one item, newest first: whether they have seen this variant. */
export async function listItemAttempts(
	db: Executor,
	userId: string,
	itemId: string
): Promise<Attempt[]> {
	return db
		.select()
		.from(attempt)
		.where(and(eq(attempt.userId, userId), eq(attempt.itemId, itemId)))
		.orderBy(desc(attempt.submittedAt), desc(attempt.id));
}

/** Whether the learner has already answered the item in a mode with one answer per item. */
export const isSingleAnswerMode = (mode: AttemptMode): boolean =>
	(singleAnswerModes as readonly string[]).includes(mode);

export interface NewVerdict {
	attemptId: string;
	source: VerdictSource;
	outcome: VerdictOutcome;
	score?: number;
	firstErrorStep?: number;
	misconceptionId?: string;
	detail?: VersionedJson;
	/** The version of the checker that produced it, for example `cas-1.4.0`. */
	engineVersion: string;
}

export async function addVerdict(db: Executor, input: NewVerdict): Promise<Verdict> {
	const [row] = await db.insert(verdict).values(input).returning();
	return row!;
}

/** The verdicts of an attempt, oldest first. */
export async function listVerdicts(db: Executor, attemptId: string): Promise<Verdict[]> {
	return db
		.select()
		.from(verdict)
		.where(eq(verdict.attemptId, attemptId))
		.orderBy(asc(verdict.createdAt), asc(verdict.id));
}

export interface NewFeedback {
	attemptId: string;
	bodyMd: string;
	citations?: VersionedJson;
	model?: string;
	promptVersion?: string;
}

export async function addFeedback(db: Executor, input: NewFeedback): Promise<Feedback> {
	const [row] = await db.insert(feedback).values(input).returning();
	return row!;
}

/** The explanations of an attempt, newest first. */
export async function listFeedback(db: Executor, attemptId: string): Promise<Feedback[]> {
	return db
		.select()
		.from(feedback)
		.where(eq(feedback.attemptId, attemptId))
		.orderBy(desc(feedback.createdAt), desc(feedback.id));
}

export interface ResolveOptions {
	/**
	 * The FSRS grade for the outcome, written together with it because the outcome columns are
	 * written once. Null leaves it empty. Called inside the transaction.
	 */
	grade?: (resolution: Resolution, attempt: Attempt) => number | null;
	/** Resolve again after an accepted appeal: allowed for this transaction only. */
	correction?: boolean;
}

export interface ResolvedAttempt {
	attempt: Attempt;
	resolution: Resolution;
}

/**
 * Resolves the verdicts of an attempt, under the policy version of the attempt, and writes the
 * outcome. The attempt is locked while this runs, so two workers cannot write different outcomes.
 *
 * The caller decides when to resolve, once every verdict it waits for has arrived: an `ai` verdict
 * that comes before the `self` verdict must not be resolved alone, because the outcome is written
 * once. An attempt without any verdict is refused (`no_verdicts`); a skipped task gets a verdict
 * of its own. A resolved attempt is refused (`already_resolved`) unless this is a `correction`.
 *
 * `resolution.conflict` means two deterministic verdicts disagreed: the caller flags the item.
 */
export async function resolveAttempt(
	db: Executor,
	attemptId: string,
	options: ResolveOptions = {}
): Promise<ResolvedAttempt> {
	return db.transaction(async (tx) => {
		const [current] = await tx
			.select()
			.from(attempt)
			.where(eq(attempt.id, attemptId))
			.for('update')
			.limit(1);
		if (!current) throw new LearningError('not_found', 'attempt not found');
		if (current.outcome !== 'pending' && !options.correction) {
			throw new LearningError('already_resolved', 'the attempt has an outcome already');
		}

		const verdicts = await listVerdicts(tx, attemptId);
		if (verdicts.length === 0) throw new LearningError('no_verdicts', 'the attempt has no verdict');

		const policyRow = await getPolicy(tx, current.policyVersion);
		if (!policyRow)
			throw new LearningError('policy_missing', 'the policy of the attempt is missing');
		const resolution = resolveOutcome(verdicts, policyRow.params as PolicyParams);

		const grade = options.grade?.(resolution, current) ?? null;
		if (options.correction)
			await tx.execute(sql`select set_config('teach.attempt_correction', 'on', true)`);
		const [updated] = await tx
			.update(attempt)
			.set({
				outcome: resolution.outcome satisfies AttemptOutcome,
				outcomeSource: resolution.source,
				fsrsGrade: resolution.outcome === 'inconclusive' ? null : grade
			})
			.where(eq(attempt.id, attemptId))
			.returning();
		return { attempt: updated!, resolution };
	});
}
