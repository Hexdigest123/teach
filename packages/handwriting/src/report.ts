import { evaluate, REQUIRED_REAL_ANSWERS, renderReport, type EvaluationCase } from './evaluate';
import { faithfulReader, tidyingReader } from './stub';
import type { VisionPage } from './transcribe';

/**
 * The evaluation report of the stub readers over the test set: what `bun run evaluate` prints
 * and what is kept in tests/fixtures/handwriting/REPORT.md. The set holds synthetic cases and
 * the readers are stubs, because there is no real provider and no collection of real handwritten
 * answers here. The numbers show that the harness counts what it has to count; they say nothing
 * about a real model.
 */
export async function buildReportText(
	cases: readonly EvaluationCase[],
	page: VisionPage
): Promise<string> {
	const faithful = await evaluate(cases, faithfulReader, page);
	const tidying = await evaluate(cases, tidyingReader, page);
	return [
		'# Handwriting evaluation',
		'',
		renderReport('Stub reader that transcribes as written', faithful, [
			'This stub copies the paper and makes the misreadings that the cases list.'
		]),
		renderReport('Stub reader that tidies up (self-check of the harness)', tidying, [
			'This stub returns the corrected answer wherever a case has a deliberate error. The silent corrections it makes must be counted; if they were not, the harness would not see the failure it exists for.'
		]),
		`Status of the exit criterion: the measurement on ${REQUIRED_REAL_ANSWERS} real handwritten answers is OPEN. It needs a vision provider and your own handwriting. The cases above are synthetic and the readers are stubs.`,
		''
	].join('\n');
}
