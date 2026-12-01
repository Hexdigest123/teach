import {
	factoryMisconceptions,
	findExplanationInput,
	findServerItem,
	insertExplanationOnce,
	listFeedback,
	listSkillPassages,
	type Db
} from '@teach/db';
import type { explainAttempt as explainDefinition, InputOf } from '@teach/jobs';
import type { Gateway } from '@teach/llm';
import { explainAttempt, explainMessage } from '@teach/prompts';
import { validCitations } from './explain-citations';
import type { JobHandler } from '../handler';
import { explanationCandidates } from './explain-candidates';
import { workerGateway } from './gateway';

/** What the explanation is stored under in `feedback.prompt_version`. */
export const explanationPromptVersion = `${explainAttempt.id}@${explainAttempt.version}`;

export interface ExplainDeps {
	gateway: (db: Db) => Gateway;
}

/** A failure the admin reads in the job list: the reason word, never the model's text. */
class ExplainError extends Error {
	constructor(reason: string) {
		super(reason);
		this.name = 'ExplainError';
	}
}

function answerText(answer: unknown): string {
	const rest = { ...((answer ?? {}) as Record<string, unknown>) };
	delete rest.schema_version;
	return JSON.stringify(rest);
}

/**
 * After a verdict exists, the explainer slot writes the explanation of the attempt and picks
 * the misconception that fits from the catalogue of the item's skill. Everything before the commit
 * may run again after a crash: it only reads and calls the model. The row in `feedback` is
 * written by the effect of the commit, once, and only when this prompt version has not
 * written one for the attempt yet.
 */
export function createExplainHandler(
	deps: ExplainDeps
): JobHandler<InputOf<typeof explainDefinition>> {
	return async (context) => {
		const { attemptId, locale } = context.input;
		const input = await findExplanationInput(context.db, attemptId);
		if (!input) throw new ExplainError('attempt_not_found');
		// No verdict, no explanation: the answer is not decided and nothing may be said about it.
		const verdict = input.verdicts.at(-1);
		if (!verdict) throw new ExplainError('no_verdict');

		const written = await listFeedback(context.db, attemptId);
		if (written.some((row) => row.promptVersion === explanationPromptVersion)) {
			await context.commit();
			return;
		}

		// The material the task is about: the passages its skills were drawn from, when processed.
		// The primary skill sorts first; its catalogue holds the misconceptions to choose from.
		const skillIds = (await findServerItem(context.db, input.attempt.itemId))?.skillIds ?? [];
		const candidates = explanationCandidates(
			skillIds[0] === undefined ? [] : await factoryMisconceptions(context.db, skillIds[0]),
			input.item.params
		);
		const passages = await listSkillPassages(context.db, input.attempt.courseId, skillIds);
		const result = await deps.gateway(context.db).generateObject({
			role: 'explainer',
			prompt: explainAttempt,
			schema: explainAttempt.output,
			messages: [
				{
					role: 'user',
					content: explainMessage({
						locale,
						taskMd: input.item.promptMd,
						answer: answerText(input.attempt.answer),
						referenceSolutionMd: input.item.referenceSolutionMd,
						verdict: { outcome: verdict.outcome, firstErrorStep: verdict.firstErrorStep },
						candidates,
						passages: passages.map((passage) => ({
							id: passage.id,
							label:
								passage.pageFrom === passage.pageTo
									? `${passage.filename}, p. ${passage.pageFrom}`
									: `${passage.filename}, pp. ${passage.pageFrom}-${passage.pageTo}`,
							textMd: passage.contentMd
						}))
					})
				}
			],
			context: {
				userId: input.attempt.userId,
				courseId: input.attempt.courseId,
				jobRunId: context.run.id,
				entityKind: 'attempt',
				entityId: attemptId
			}
		});
		if (!result.ok) throw new ExplainError(`explainer_${result.reason}`);

		// An id that is not one of the candidates is no choice: it becomes "no match".
		const explanationMd = result.value.explanationMd.trim();
		const citations = validCitations(
			result.value.citations,
			explanationMd,
			passages.map((passage) => passage.id)
		);
		const chosen = candidates.find((candidate) => candidate.id === result.value.misconceptionId);
		await context.commit(async (tx) => {
			await insertExplanationOnce(tx, {
				attemptId,
				bodyMd: explanationMd,
				model: result.model,
				promptVersion: explanationPromptVersion,
				misconceptionId: chosen?.id ?? null,
				citations
			});
		});
	};
}

export const explainHandler = createExplainHandler({ gateway: workerGateway });
