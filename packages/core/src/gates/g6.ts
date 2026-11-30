import type { Json } from '../index';
import { ask, finish, skipped } from './kit';
import { renderPrompt } from './render';
import {
	GateInfrastructureError,
	type GateFailure,
	type GatePorts,
	type GateResult,
	type GateTemplate,
	type Sample
} from './types';

/** How many rendered variants the validator model solves, and how many answers must be accepted. */
export const G6_VARIANTS = 3;
export const G6_REQUIRED = 2;

/** The options (or pieces) that a choice or ordering item shows next to its text. */
function optionsOf(params: Json): { id: string; text: string }[] {
	const list =
		(params as { options?: unknown; pieces?: unknown } | null)?.options ??
		(params as { pieces?: unknown } | null)?.pieces;
	if (!Array.isArray(list)) return [];
	return list.flatMap((entry) => {
		const { id, text_md } = (entry ?? {}) as { id?: unknown; text_md?: unknown };
		return typeof id === 'string' && typeof text_md === 'string' ? [{ id, text: text_md }] : [];
	});
}

/**
 * G6 Blind solve (a warning): the validator model solves rendered variants without the
 * solution, and at least two of three answers must be accepted by the checker. A template that
 * a capable model cannot solve is ambiguous, wrong or too hard for the course.
 */
export async function runBlindSolve(
	template: GateTemplate,
	samples: readonly Sample[],
	ports: GatePorts
): Promise<GateResult> {
	const models = ports.models;
	if (models === undefined) return skipped('G6', 'no validator model');
	const chosen = samples.slice(0, G6_VARIANTS);
	const primitive = chosen[0] === undefined ? '' : ports.schemas.answerPrimitive(chosen[0].spec);
	const failures: GateFailure[] = [];
	let accepted = 0;
	try {
		for (const sample of chosen) {
			const task = renderPrompt(template.promptTemplateMd, sample.output.params);
			const options = optionsOf(sample.output.params);
			const { answer } = await models.blindSolve({
				promptMd: task,
				answerType: template.answerType,
				primitive,
				...(options.length === 0 ? {} : { options })
			});
			const miss = (code: string, message: string, tried: Json | null, verdict: string) =>
				failures.push({
					code,
					message,
					seed: sample.seed,
					counterexample: {
						label: 'blind_solve',
						seed: sample.seed,
						params: sample.output.params,
						correct: sample.output.answer,
						tried,
						verdict
					}
				});
			if (answer === null) {
				miss('blind_no_answer', 'The validator model gave no answer.', null, 'none');
				continue;
			}
			const shape = ports.schemas.parseAnswer(primitive, answer);
			if (!shape.ok) {
				miss(
					'blind_answer_shape',
					'The validator model’s answer has the wrong shape.',
					answer,
					'invalid'
				);
				continue;
			}
			const verdict = await ask(ports, sample.spec, answer);
			if (verdict.accepted) accepted += 1;
			else
				miss(
					'blind_answer_rejected',
					'The checker rejects the validator model’s answer.',
					answer,
					verdict.verdict
				);
		}
	} catch (error) {
		if (error instanceof GateInfrastructureError)
			return skipped('G6', `the validator model could not be asked (${error.message})`);
		throw error;
	}
	const passed = accepted >= Math.min(G6_REQUIRED, chosen.length);
	const result = finish('G6', passed ? [] : failures, {
		variants: chosen.length,
		accepted,
		required: G6_REQUIRED
	});
	if (!passed) result.status = 'warning';
	return result;
}
