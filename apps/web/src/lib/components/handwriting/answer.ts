import type { Cell, Transcription } from '@teach/handwriting';
import { emptyMath, type MathValue, type MatrixValue, type StepsValue } from '../answer/types.ts';
import { loadMathEngine, toMathValue } from '../answer/math-engine.ts';

/** What the inputs of the confirmation view start with: the reading, parsed like typed text. */
export interface Prefill {
	math: MathValue;
	matrix: MatrixValue | undefined;
	steps: StepsValue | undefined;
	gaps: Record<string, string>;
	code: string;
}

export async function prefillOf(transcription: Transcription): Promise<Prefill> {
	const parser = await loadMathEngine();
	const math = (cell: Cell | null) => (cell ? toMathValue(parser, cell.text) : emptyMath());
	return {
		math: math(transcription.answer),
		matrix:
			transcription.matrix.length > 0
				? { cells: transcription.matrix.map((row) => row.map((cell) => math(cell))) }
				: undefined,
		steps:
			transcription.steps.length > 0
				? { steps: transcription.steps.map((cell) => ({ math: math(cell), note: '' })) }
				: undefined,
		gaps: Object.fromEntries(
			Object.entries(transcription.gaps).map(([id, cell]) => [id, cell.text])
		),
		code: transcription.code?.text ?? ''
	};
}
