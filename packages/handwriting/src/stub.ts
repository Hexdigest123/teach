import type { HandwritingOutput, HandwritingPart } from '@teach/prompts';
import type { EvaluationCase } from './evaluate';
import type { AnswerDraft } from './structure';
import type { Vision, VisionRequest, VisionResult } from './transcribe';

/** A box for the n-th line of a page, so that the stub's readings have places on the photo. */
const boxAt = (index: number) => ({
	x: 0.08,
	y: Math.min(0.9, 0.08 + index * 0.1),
	w: 0.6,
	h: 0.08
});

const part = (text: string, index: number, uncertain: boolean): HandwritingPart => ({
	text,
	uncertain,
	page: 1,
	box: boxAt(index)
});

/**
 * The output a reader would give for an answer that reads `draft`. `uncertain` lists the
 * paths (`answer`, `step:1`, `cell:0:1`, `gap:g1`, `code`) that it marks as not sure.
 */
export function outputFromDraft(
	draft: AnswerDraft,
	uncertain: readonly string[] = []
): HandwritingOutput {
	const flagged = new Set(uncertain);
	const empty: HandwritingOutput = {
		legible: true,
		final_answer: null,
		steps: [],
		matrix: [],
		gaps: [],
		code: null
	};
	switch (draft.kind) {
		case 'math':
			return { ...empty, final_answer: part(draft.latex, 0, flagged.has('answer')) };
		case 'steps': {
			const steps = draft.lines.map((line, i) => part(line, i, flagged.has(`step:${i}`)));
			return { ...empty, steps, final_answer: steps.at(-1) ?? null };
		}
		case 'matrix':
			return {
				...empty,
				matrix: draft.rows.map((row, r) =>
					row.map((text, c) => part(text, r, flagged.has(`cell:${r}:${c}`)))
				)
			};
		case 'gaps':
			return {
				...empty,
				gaps: Object.entries(draft.values).map(([id, text], i) => ({
					id,
					part: part(text, i, flagged.has(`gap:${id}`))
				}))
			};
		case 'code':
			return { ...empty, code: part(draft.text, 0, flagged.has('code')) };
	}
}

/** A reader that answers with what the function says, for the request it gets. */
export function stubVision(
	respond: (request: VisionRequest) => HandwritingOutput | { fail: string },
	model = 'stub-vision'
): Vision & { requests: VisionRequest[] } {
	const requests: VisionRequest[] = [];
	return {
		requests,
		read(request): Promise<VisionResult> {
			requests.push(request);
			const answer = respond(request);
			return Promise.resolve(
				'fail' in answer ? { ok: false, reason: answer.fail } : { ok: true, output: answer, model }
			);
		}
	};
}

/** A reader that copies the paper, apart from the misreadings the case lists. */
export const faithfulReader = (evaluated: EvaluationCase) =>
	stubVision(() => {
		const output = outputFromDraft(evaluated.written, evaluated.stub?.uncertain);
		for (const { path, text } of evaluated.stub?.misread ?? []) replace(output, path, text);
		return output;
	}, 'stub-faithful');

/** A reader that tidies: where a case has a deliberate error it returns the corrected answer. */
export const tidyingReader = (evaluated: EvaluationCase) =>
	stubVision(() => outputFromDraft(evaluated.intended ?? evaluated.written), 'stub-tidying');

function replace(output: ReturnType<typeof outputFromDraft>, path: string, text: string): void {
	const [head, first, second] = path.split(':');
	if (head === 'answer' && output.final_answer) output.final_answer.text = text;
	else if (head === 'step') output.steps[Number(first)]!.text = text;
	else if (head === 'cell') output.matrix[Number(first)]![Number(second)]!.text = text;
	else if (head === 'gap') output.gaps.find((gap) => gap.id === first)!.part.text = text;
	else if (head === 'code' && output.code) output.code.text = text;
}
