import { findAttempt, findServerItem, listProofAssessments, type Db } from '@teach/db';
import { assessProofJob, type InputOf } from '@teach/jobs';
import type { Gateway } from '@teach/llm';
import { assessProof, assessProofMessage } from '@teach/prompts';
import { belowMinimum } from '@teach/proofs';
import {
	proofText,
	recordAssessment,
	rubricOfItem,
	scoreReply,
	type StoredAssessment
} from '@teach/proofs/store';
import type { JobHandler } from '../handler';
import { workerGateway } from './gateway';

/** What an assessment is stored under in `proof_assessment.prompt_version`. */
export const assessmentPromptVersion = `${assessProof.id}@${assessProof.version}`;

export interface ProofAssessDeps {
	gateway: (db: Db) => Gateway;
}

/** A failure the admin reads in the job list: the reason word, never the model's text. */
class AssessError extends Error {
	constructor(reason: string) {
		super(reason);
		this.name = 'AssessError';
	}
}

/**
 * One of the two independent assessments of a proof. The model returns, per criterion, whether
 * it is met and the passage that shows it; this code then looks for every passage in the
 * learner's text, and a criterion without a verbatim passage is not awarded. Everything before
 * the commit only reads and calls the model, so it may run again after a crash. The last try
 * stores a failed assessment, which makes the `ai` verdict inconclusive: the learner is never
 * judged for our failure and never passed by it.
 */
export function createProofAssessHandler(
	deps: ProofAssessDeps
): JobHandler<InputOf<typeof assessProofJob>> {
	return async (context) => {
		const { attemptId, assessor } = context.input;
		const attempt = await findAttempt(context.db, attemptId);
		if (!attempt) throw new AssessError('attempt_not_found');
		const item = await findServerItem(context.db, attempt.itemId);
		const rubric = item ? rubricOfItem(item.key.checkerSpec) : null;
		if (!item || !rubric) throw new AssessError('rubric_missing');

		const done = await listProofAssessments(context.db, attemptId);
		if (attempt.outcome !== 'pending' || done.some((row) => row.assessor === assessor)) {
			await context.commit();
			return;
		}
		const answer = proofText(attempt.answer);
		// Zero by rule is written when the answer is received; nothing is asked of a model.
		if (belowMinimum(rubric, answer)) {
			await context.commit();
			return;
		}

		const result = await deps.gateway(context.db).generateObject({
			role: assessor,
			prompt: assessProof,
			schema: assessProof.output,
			messages: [
				{
					role: 'user',
					content: assessProofMessage({
						taskMd: item.promptMd,
						referenceSolutionMd: item.key.referenceSolutionMd,
						criteria: rubric.criteria,
						answer
					})
				}
			],
			context: {
				userId: attempt.userId,
				courseId: attempt.courseId,
				jobRunId: context.run.id,
				entityKind: 'attempt',
				entityId: attemptId
			}
		});

		let stored: StoredAssessment;
		let model: string | null = null;
		if (result.ok) {
			stored = scoreReply(rubric, answer, result.value.criteria);
			model = result.model;
		} else if (context.attempt >= assessProofJob.retry.attempts) {
			stored = { schema_version: 1, status: 'failed', reason: result.reason };
		} else {
			throw new AssessError(`${assessor}_${result.reason}`);
		}
		await context.commit(async (tx) => {
			await recordAssessment(tx, {
				attemptId,
				assessor,
				model,
				promptVersion: assessmentPromptVersion,
				stored
			});
		});
	};
}

export const proofAssessHandler = createProofAssessHandler({ gateway: workerGateway });
