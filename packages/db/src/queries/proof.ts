import { asc, eq } from 'drizzle-orm';
import type { Executor, Tx } from '../client';
import { attempt, proofAssessment } from '../schema';
import type { ProofAssessor } from '../schema';
import type { Versioned } from '../schema';
import type { Attempt } from './attempt';

export type ProofAssessmentRow = typeof proofAssessment.$inferSelect;

export interface NewProofAssessment {
	attemptId: string;
	assessor: ProofAssessor;
	model: string | null;
	promptVersion: string;
	result: Versioned;
}

/**
 * Stores one assessment. The second one of the same assessor for the same attempt is dropped and
 * null is returned: a job that ran twice changes nothing.
 */
export async function insertProofAssessment(
	db: Executor,
	input: NewProofAssessment
): Promise<ProofAssessmentRow | null> {
	const [row] = await db.insert(proofAssessment).values(input).onConflictDoNothing().returning();
	return row ?? null;
}

/** The assessments of an attempt, in the order they were made. */
export async function listProofAssessments(
	db: Executor,
	attemptId: string
): Promise<ProofAssessmentRow[]> {
	return db
		.select()
		.from(proofAssessment)
		.where(eq(proofAssessment.attemptId, attemptId))
		.orderBy(asc(proofAssessment.createdAt), asc(proofAssessment.id));
}

/**
 * Takes the lock of an attempt for the rest of the transaction, so that the last assessment and
 * the self-assessment, which may finish at the same moment, do not both resolve it.
 */
export async function lockAttempt(tx: Tx, attemptId: string): Promise<Attempt | undefined> {
	const [row] = await tx
		.select()
		.from(attempt)
		.where(eq(attempt.id, attemptId))
		.for('update')
		.limit(1);
	return row;
}
