import { formatMath, renderPrompt } from './render';
import { finish, optionsOf, skipped } from './kit';
import {
	GateInfrastructureError,
	type GateFailure,
	type GatePorts,
	type GateResult,
	type GateTemplate,
	type Sample
} from './types';

const tokens = (text: string): string[] =>
	text.toLowerCase().match(/-?\d+(?:[.,]\d+)?|\p{L}+/gu) ?? [];

/** Whether the tokens of the answer, at least two, stand next to each other in the task. */
function containsRun(task: string[], answer: string[]): boolean {
	if (answer.length < 2) return false;
	for (let start = 0; start + answer.length <= task.length; start += 1)
		if (answer.every((token, offset) => task[start + offset] === token)) return true;
	return false;
}

export interface TextOptions {
	/** The language of the course. */
	language: string;
	skillName?: string;
}

/**
 * G7 Text (a warning): the rendered task does not reveal the answer, is unambiguous, uses the
 * course's notation and language and refers to nothing that is missing. The checks that need
 * no model run always; the rest is asked of the validator model when there is one.
 */
export async function runText(
	template: GateTemplate,
	samples: readonly Sample[],
	ports: GatePorts,
	options: TextOptions
): Promise<GateResult> {
	const sample = samples[0];
	if (sample === undefined) return skipped('G7', 'G2');
	const failures: GateFailure[] = [];
	const task = renderPrompt(template.promptTemplateMd, sample.output.params);
	const answerText = formatMath(sample.output.answer);
	const note = (code: string, message: string, evidence?: Record<string, string>) =>
		failures.push({ code, message, seed: sample.seed, ...(evidence ? { evidence } : {}) });

	if (/\{\{\s*\w+\s*\}\}/.test(task))
		note('text_unresolved', 'The rendered task still contains a placeholder.', { task });
	// A single number such as "2" appears in most tasks; two or more in a row, written out, are a leak.
	if (containsRun(tokens(task), tokens(answerText)))
		note('text_reveals_answer', 'The task contains the answer.', { answer: answerText });

	let modelReview = false;
	if (ports.models !== undefined) {
		try {
			const choices = optionsOf(sample.output.params);
			const review = await ports.models.reviewText({
				promptMd: task,
				...(choices.length === 0 ? {} : { options: choices }),
				answerText,
				language: options.language,
				...(options.skillName === undefined ? {} : { skillName: options.skillName })
			});
			modelReview = true;
			const evidence = review.notes === '' ? undefined : { notes: review.notes };
			if (review.revealsAnswer && !failures.some((f) => f.code === 'text_reveals_answer'))
				note('text_reveals_answer', 'The task gives away the answer.', evidence);
			if (review.ambiguous)
				note('text_ambiguous', 'The task can be read in more than one way.', evidence);
			if (review.otherNotation)
				note(
					'text_notation',
					'The task uses another notation or language than the course.',
					evidence
				);
			if (review.missingReference)
				note('text_missing_reference', 'The task refers to something that is not there.', evidence);
		} catch (error) {
			if (!(error instanceof GateInfrastructureError)) throw error;
		}
	}
	const result = finish('G7', failures, { model_review: modelReview, task_length: task.length });
	if (failures.length > 0) result.status = 'warning';
	return result;
}
