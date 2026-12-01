import { GateInfrastructureError, type GateModels, type Json, type TextReview } from '@teach/core';
import type { ModelGateway } from '@teach/ingest';
import { factoryBlindSolve, factoryReviewText, untrusted } from '@teach/prompts';
import { ModelFailure, ask } from './model';

/** How each answer primitive is written in `answer_json`, for the validator model that solves blind. */
export const answerFormats: Record<string, string> = {
	number:
		'MathJSON of a number: 5, ["Rational", 1, 2], ["Sqrt", 2], 0.25. Exact values where the task has them.',
	probability: 'MathJSON of a number between 0 and 1: ["Rational", 1, 4] or 0.25.',
	expression:
		'MathJSON of an expression: ["Add", ["Power", "x", 2], ["Multiply", -3, "x"], 2] for x^2 - 3x + 2. Variables are plain names; operators are Add, Subtract, Multiply, Divide, Power, Negate, Sqrt, Rational.',
	function: 'MathJSON of an expression in the declared variables.',
	number_set:
		'A JSON list of MathJSON numbers, each element once: [2, 5] or [["Rational", 1, 2], 3].',
	expression_set: 'A JSON list of MathJSON expressions, each once.',
	set_equal: 'A JSON list of MathJSON values, each once.',
	interval:
		'A JSON list of intervals {"lo": number, "hi": number, "lo_closed": true, "hi_closed": false}.',
	matrix: 'MathJSON of a matrix as a list of rows: ["List", ["List", 1, 2], ["List", 3, 4]].',
	span: 'A JSON list of vectors; a vector is ["List", 1, 0].',
	basis: 'A JSON list of vectors; a vector is ["List", 1, 0].',
	eigenpairs:
		'A JSON list of {"value": number, "vectors": [vector]}; a vector is ["List", 1, 0]. One entry per eigenvalue, with a basis of its eigenspace.',
	choice:
		'The id of the right option as a JSON string such as "b", or a list of ids when several are right.',
	ordering: 'A JSON list of the ids of the pieces in the right order.',
	gaps: 'A JSON list with the id that fills each gap, in order.',
	steps: 'A JSON list of MathJSON expressions, one per line of the derivation.'
};

/** The options of a choice, ordering or gap item, set below its text as the learner sees them. */
function optionsText(options: { id: string; text: string }[] | undefined): string {
	if (options === undefined || options.length === 0) return '';
	return `\n\nOptions:\n${options.map((o) => `${o.id}) ${o.text}`).join('\n')}`;
}

function parseAnswer(text: string, primitive: string): Json | null {
	const trimmed = text.trim();
	if (trimmed === '') return null;
	try {
		return JSON.parse(trimmed) as Json;
	} catch {
		// Models often write the id of an option bare (c) instead of as a JSON string ("c").
		if (primitive === 'choice' && /^[A-Za-z0-9_-]+$/.test(trimmed)) return trimmed;
		return null;
	}
}

/**
 * The validator model behind G6 and G7, through the gateway's `validator` slot. A budget that is
 * reached or a slot that is not set up is reported as `GateInfrastructureError`, which the gates
 * turn into a skipped gate: no template is rejected because the validator could not be asked.
 */
export function createGateModels(
	gateway: ModelGateway,
	context: { userId: string | null; courseId: string; jobRunId: string | null; entityId: string }
): GateModels {
	const call = {
		userId: context.userId,
		courseId: context.courseId,
		jobRunId: context.jobRunId,
		entityKind: 'item_template',
		entityId: context.entityId
	};
	const guard = async <T>(work: () => Promise<T>): Promise<T> => {
		try {
			return await work();
		} catch (error) {
			if (error instanceof ModelFailure && error.kind !== 'transient')
				throw new GateInfrastructureError(error.message);
			throw error;
		}
	};
	return {
		blindSolve: (task) =>
			guard(async () => {
				const format = answerFormats[task.primitive] ?? 'JSON';
				const options = optionsText(task.options);
				const { value } = await ask(gateway, {
					prompt: factoryBlindSolve,
					role: 'validator',
					context: call,
					messages: [
						{
							role: 'user',
							content: [
								`Answer format: ${format}`,
								untrusted('task', task.promptMd + options)
							].join('\n\n')
						}
					]
				});
				return { answer: parseAnswer(value.answer_json, task.primitive) };
			}),
		reviewText: (task) =>
			guard(async (): Promise<TextReview> => {
				const { value } = await ask(gateway, {
					prompt: factoryReviewText,
					role: 'validator',
					context: call,
					messages: [
						{
							role: 'user',
							content: [
								`Language of the course: ${task.language}.`,
								task.skillName === undefined ? '' : `Skill: ${task.skillName}.`,
								`Correct answer: ${task.answerText}`,
								untrusted('task', task.promptMd + optionsText(task.options))
							]
								.filter((line) => line !== '')
								.join('\n\n')
						}
					]
				});
				return {
					revealsAnswer: value.reveals_answer,
					ambiguous: value.ambiguous,
					otherNotation: value.other_notation,
					missingReference: value.missing_reference,
					notes: value.notes
				};
			})
	};
}
