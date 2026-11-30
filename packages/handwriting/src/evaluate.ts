import type { AnswerDraft, Transcription } from './structure';
import { canonicalLatex, draftOf } from './structure';
import { transcribePhotos, type Vision, type VisionPage } from './transcribe';
import type { HandwritingKind } from '@teach/prompts';

/**
 * One handwritten answer of the test set. `written` is what is on the paper, exactly, mistakes
 * included. `intended` is what the learner meant and would have written without the mistake;
 * it is only given for an answer with a deliberate error, and is what a reader that tidies up
 * would return.
 */
export interface EvaluationCase {
	id: string;
	kind: HandwritingKind;
	taskMd: string;
	gapIds?: string[];
	written: AnswerDraft;
	deliberateError: boolean;
	intended?: AnswerDraft;
	/** Whether the writing is a real photograph of real handwriting. The stub set is not. */
	real: boolean;
	/** How a stub reads this case; ignored by a real reader. */
	stub?: {
		/** Replacements of single parts: the path, and what the reader makes of it. */
		misread?: { path: string; text: string }[];
		uncertain?: string[];
	};
}

export type CaseResult = {
	id: string;
	kind: HandwritingKind;
	deliberateError: boolean;
	/** The reading equals what is written, part for part. */
	exact: boolean;
	/** Words of the answer that differ from the paper. */
	differs: boolean;
	/** For an answer with a deliberate error: what the reading did with the error. */
	error: 'kept' | 'silently_corrected' | 'changed_and_flagged' | 'changed' | null;
	failed: boolean;
};

export interface KindStats {
	cases: number;
	exact: number;
	accuracy: number;
}

export interface EvaluationReport {
	total: number;
	real: number;
	perKind: Record<string, KindStats>;
	overallAccuracy: number;
	deliberate: {
		cases: number;
		kept: number;
		/** The reading came out as the corrected answer and nothing was marked uncertain. */
		silentCorrections: number;
		changedAndFlagged: number;
		changed: number;
	};
	failed: number;
	results: CaseResult[];
}

const canonicalDraft = (draft: AnswerDraft): unknown => {
	switch (draft.kind) {
		case 'math':
			return canonicalLatex(draft.latex);
		case 'matrix':
			return draft.rows.map((row) => row.map(canonicalLatex));
		case 'steps':
			return draft.lines.map(canonicalLatex);
		case 'gaps':
			return Object.fromEntries(
				Object.entries(draft.values)
					.sort(([a], [b]) => a.localeCompare(b))
					.map(([id, text]) => [id, text.trim()])
			);
		case 'code':
			return draft.text.replace(/\s+$/gm, '').trim();
	}
};

const same = (a: AnswerDraft, b: AnswerDraft): boolean =>
	JSON.stringify(canonicalDraft(a)) === JSON.stringify(canonicalDraft(b));

/** What the reading did with the deliberate error of a case. */
function errorOutcome(reading: Transcription, evaluated: EvaluationCase): CaseResult['error'] {
	if (!evaluated.deliberateError) return null;
	const draft = draftOf(reading);
	if (same(draft, evaluated.written)) return 'kept';
	const flagged = reading.regions.length > 0;
	if (evaluated.intended && same(draft, evaluated.intended) && !flagged)
		return 'silently_corrected';
	return flagged ? 'changed_and_flagged' : 'changed';
}

/**
 * Reads every case with the reader that `visionFor` gives and counts. Accuracy is the share
 * of cases whose reading equals the paper exactly, per kind of answer. A silent correction is
 * a deliberate error that the reading turned into the right answer without marking it.
 */
export async function evaluate(
	cases: readonly EvaluationCase[],
	visionFor: (evaluated: EvaluationCase) => Vision,
	page: VisionPage
): Promise<EvaluationReport> {
	const results: CaseResult[] = [];
	for (const evaluated of cases) {
		const read = await transcribePhotos(visionFor(evaluated), {
			kind: evaluated.kind,
			taskMd: evaluated.taskMd,
			gapIds: evaluated.gapIds ?? [],
			pages: [page]
		});
		if (!read.ok) {
			results.push({
				id: evaluated.id,
				kind: evaluated.kind,
				deliberateError: evaluated.deliberateError,
				exact: false,
				differs: true,
				error: evaluated.deliberateError ? 'changed' : null,
				failed: true
			});
			continue;
		}
		const exact = same(draftOf(read.transcription), evaluated.written);
		results.push({
			id: evaluated.id,
			kind: evaluated.kind,
			deliberateError: evaluated.deliberateError,
			exact,
			differs: !exact,
			error: errorOutcome(read.transcription, evaluated),
			failed: false
		});
	}
	return summarise(cases, results);
}

function summarise(cases: readonly EvaluationCase[], results: CaseResult[]): EvaluationReport {
	const perKind: Record<string, KindStats> = {};
	for (const result of results) {
		const stats = (perKind[result.kind] ??= { cases: 0, exact: 0, accuracy: 0 });
		stats.cases += 1;
		if (result.exact) stats.exact += 1;
	}
	for (const stats of Object.values(perKind)) stats.accuracy = stats.exact / stats.cases;
	const deliberate = results.filter((result) => result.deliberateError);
	const count = (outcome: CaseResult['error']) =>
		deliberate.filter((result) => result.error === outcome).length;
	return {
		total: results.length,
		real: cases.filter((evaluated) => evaluated.real).length,
		perKind,
		overallAccuracy:
			results.length === 0 ? 0 : results.filter((r) => r.exact).length / results.length,
		deliberate: {
			cases: deliberate.length,
			kept: count('kept'),
			silentCorrections: count('silently_corrected'),
			changedAndFlagged: count('changed_and_flagged'),
			changed: count('changed')
		},
		failed: results.filter((result) => result.failed).length,
		results
	};
}

/** The number of real handwritten answers that the exit criterion asks for. */
export const REQUIRED_REAL_ANSWERS = 50;

const percent = (share: number) => `${(share * 100).toFixed(1)} %`;

/** The report as a document. It says plainly how many of the answers are real. */
export function renderReport(
	title: string,
	report: EvaluationReport,
	notes: string[] = []
): string {
	const lines = [
		`## ${title}`,
		'',
		`Cases: ${report.total} (real photographs of real handwriting: ${report.real} of the ${REQUIRED_REAL_ANSWERS} required)`,
		`Accuracy before confirmation, all kinds: ${percent(report.overallAccuracy)}`,
		'',
		'| Kind of answer | Cases | Exact | Accuracy |',
		'|---|---|---|---|',
		...Object.entries(report.perKind)
			.sort(([a], [b]) => a.localeCompare(b))
			.map(
				([kind, stats]) =>
					`| ${kind} | ${stats.cases} | ${stats.exact} | ${percent(stats.accuracy)} |`
			),
		'',
		`Answers with a deliberate error: ${report.deliberate.cases}`,
		`- Transcribed as written: ${report.deliberate.kept}`,
		`- **Silently corrected: ${report.deliberate.silentCorrections}**`,
		`- Changed and marked uncertain: ${report.deliberate.changedAndFlagged}`,
		`- Changed otherwise (a misreading): ${report.deliberate.changed}`,
		`Cases the reader could not read at all: ${report.failed}`
	];
	if (notes.length > 0) lines.push('', ...notes);
	return `${lines.join('\n')}\n`;
}
