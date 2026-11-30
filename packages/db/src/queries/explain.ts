import { and, asc, eq, sql } from 'drizzle-orm';
import type { Executor, Tx } from '../client';
import { attempt, feedback, item, verdict, type Versioned } from '../schema';

/** What the explainer needs of an attempt. It is read by the worker only, never sent to a browser before a verdict. */
export interface ExplanationInput {
	attempt: {
		id: string;
		userId: string;
		courseId: string;
		itemId: string;
		answer: Versioned;
		outcome: string;
	};
	item: {
		promptMd: string;
		answerType: string;
		referenceSolutionMd: string | null;
		params: unknown;
	};
	verdicts: {
		source: string;
		outcome: string;
		firstErrorStep: number | null;
		misconceptionId: string | null;
	}[];
}

/** The attempt with its item and verdicts, or undefined. An attempt without a verdict is returned with an empty list. */
export async function findExplanationInput(
	db: Executor,
	attemptId: string
): Promise<ExplanationInput | undefined> {
	const [row] = await db
		.select({
			id: attempt.id,
			userId: attempt.userId,
			courseId: attempt.courseId,
			itemId: attempt.itemId,
			answer: attempt.answer,
			outcome: attempt.outcome,
			promptMd: item.promptMd,
			answerType: item.answerType,
			referenceSolutionMd: item.referenceSolutionMd,
			params: item.params
		})
		.from(attempt)
		.innerJoin(item, and(eq(item.id, attempt.itemId), eq(item.courseId, attempt.courseId)))
		.where(eq(attempt.id, attemptId));
	if (!row) return undefined;
	const verdicts = await db
		.select({
			source: verdict.source,
			outcome: verdict.outcome,
			firstErrorStep: verdict.firstErrorStep,
			misconceptionId: verdict.misconceptionId
		})
		.from(verdict)
		.where(eq(verdict.attemptId, attemptId))
		.orderBy(asc(verdict.createdAt), asc(verdict.id));
	return {
		attempt: {
			id: row.id,
			userId: row.userId,
			courseId: row.courseId,
			itemId: row.itemId,
			answer: row.answer,
			outcome: row.outcome
		},
		item: {
			promptMd: row.promptMd,
			answerType: row.answerType,
			referenceSolutionMd: row.referenceSolutionMd,
			params: row.params
		},
		verdicts
	};
}

export interface NewExplanation {
	attemptId: string;
	bodyMd: string;
	model: string | null;
	/** `<prompt id>@<version>`. */
	promptVersion: string;
	misconceptionId: string | null;
	/** Passages of the course material the explanation rests on, with the sentence that rests on each. */
	citations?: readonly { passageId: string; sentence: string | null }[];
}

/**
 * Stores the explanation of an attempt unless one written by the same prompt version exists
 * already. The attempt row is locked while this runs, so two writers cannot both insert.
 * Returns false when nothing was written.
 */
export async function insertExplanationOnce(tx: Tx, input: NewExplanation): Promise<boolean> {
	await tx.execute(
		sql`select 1 from ${attempt} where ${attempt.id} = ${input.attemptId} for update`
	);
	const existing = await tx
		.select({ id: feedback.id })
		.from(feedback)
		.where(
			and(eq(feedback.attemptId, input.attemptId), eq(feedback.promptVersion, input.promptVersion))
		)
		.limit(1);
	if (existing.length > 0) return false;
	await tx.insert(feedback).values({
		attemptId: input.attemptId,
		bodyMd: input.bodyMd,
		model: input.model,
		promptVersion: input.promptVersion,
		misconceptionId: input.misconceptionId,
		citations: {
			schema_version: 1,
			items: (input.citations ?? []).map((citation) => ({
				passage_id: citation.passageId,
				sentence: citation.sentence
			}))
		}
	});
	return true;
}
