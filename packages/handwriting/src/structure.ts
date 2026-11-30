import type { HandwritingKind, HandwritingOutput, HandwritingPart } from '@teach/prompts';

/** A rectangle on a page, as fractions of the page: x and y from the top left. */
export interface Box {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** One part of the answer as read from the paper. */
export interface Cell {
	text: string;
	/** The reader was not sure of this part: the confirmation view marks it. */
	uncertain: boolean;
	/** Counted from 1, in the order the pages were taken. */
	page: number;
	box: Box | null;
}

/** An uncertain part, with where it is on the photo and where it is in the answer. */
export interface Region {
	/** `answer`, `step:2`, `cell:1:0`, `gap:g1` or `code`: counted from 0 where it is a position. */
	path: string;
	page: number;
	box: Box | null;
	text: string;
}

/**
 * What is stored with the first photo of an answer: the reading, in the shape of the item. The
 * learner corrects it in the answer input before it counts; the checker never sees this.
 */
export interface Transcription {
	schema_version: 1;
	kind: HandwritingKind;
	legible: boolean;
	answer: Cell | null;
	steps: Cell[];
	matrix: Cell[][];
	gaps: Record<string, Cell>;
	code: Cell | null;
	regions: Region[];
}

/** The layouts of the answer inputs that a photo can fill, and the kind each one is read as. */
export function handwritingKindOf(layout: {
	kind: string;
	gaps?: readonly { options?: readonly unknown[] | undefined }[];
}): HandwritingKind | null {
	switch (layout.kind) {
		case 'math':
			return 'formula';
		case 'set':
			return 'set';
		case 'matrix':
			return 'matrix';
		case 'steps':
			return 'steps';
		case 'code':
			return 'code';
		case 'gaps':
			// A gap that is chosen from a list is not a thing to photograph.
			return layout.gaps?.every((gap) => gap.options === undefined || gap.options.length === 0)
				? 'gaps'
				: null;
		default:
			return null;
	}
}

const unclear = /\\square|\\text\{\s*\?\s*\}|\?\?/;

const clamp = (value: number): number =>
	Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

function boxOf(box: HandwritingPart['box']): Box | null {
	if (box === null) return null;
	const x = clamp(box.x);
	const y = clamp(box.y);
	const w = Math.min(clamp(box.w), 1 - x);
	const h = Math.min(clamp(box.h), 1 - y);
	return w > 0 && h > 0 ? { x, y, w, h } : null;
}

function cellOf(part: HandwritingPart, pageCount: number, keepLayout: boolean): Cell {
	const text = keepLayout ? part.text.replace(/\s+$/, '') : part.text.trim();
	const page = Number.isInteger(part.page) && part.page >= 1 && part.page <= pageCount;
	return {
		text,
		// An empty part and a part with a gap in it are never confident, whatever the model says.
		uncertain: part.uncertain || text.trim() === '' || unclear.test(text),
		page: page ? part.page : 1,
		box: page ? boxOf(part.box) : null
	};
}

const emptyCell = (): Cell => ({ text: '', uncertain: true, page: 1, box: null });

export interface NormaliseOptions {
	/** For the kind "gaps": the ids of the gaps, in order. */
	gapIds?: readonly string[];
	pageCount: number;
}

/**
 * The output of the model in the shape of the item. Positions are made sane, a part that
 * cannot be trusted is marked uncertain, and a gap the model left out is there and empty, so
 * that the learner sees what is missing. The text itself is never changed beyond trimming:
 * what the model wrote is what the learner is shown.
 */
export function normaliseTranscription(
	kind: HandwritingKind,
	output: HandwritingOutput,
	options: NormaliseOptions
): Transcription {
	const { pageCount } = options;
	const code = kind === 'code';
	const cell = (part: HandwritingPart) => cellOf(part, pageCount, code);

	const steps = output.steps.map(cell);
	let answer = output.final_answer ? cell(output.final_answer) : null;
	const effectiveSteps = kind === 'steps' && steps.length === 0 && answer ? [answer] : steps;
	if (answer === null && (kind === 'formula' || kind === 'set' || kind === 'steps')) {
		answer = effectiveSteps.at(-1) ?? null;
	}

	const rows = output.matrix.map((row) => row.map(cell));
	const width = Math.max(0, ...rows.map((row) => row.length));
	const matrix = rows.map((row) => [
		...row,
		...Array.from({ length: width - row.length }, emptyCell)
	]);

	const gaps: Record<string, Cell> = {};
	if (kind === 'gaps') {
		for (const id of options.gapIds ?? []) {
			const found = output.gaps.find((gap) => gap.id === id);
			gaps[id] = found ? cell(found.part) : emptyCell();
		}
	}

	const transcription: Transcription = {
		schema_version: 1,
		kind,
		legible: output.legible,
		answer: kind === 'formula' || kind === 'set' || kind === 'steps' ? answer : null,
		steps: kind === 'formula' || kind === 'steps' ? effectiveSteps : [],
		matrix: kind === 'matrix' ? matrix : [],
		gaps,
		code: kind === 'code' && output.code ? cell(output.code) : null,
		regions: []
	};
	if (!output.legible) markAllUncertain(transcription);
	transcription.regions = regionsOf(transcription);
	return transcription;
}

function markAllUncertain(transcription: Transcription): void {
	const all = [
		transcription.answer,
		...transcription.steps,
		...transcription.matrix.flat(),
		...Object.values(transcription.gaps),
		transcription.code
	];
	for (const cell of all) if (cell) cell.uncertain = true;
}

/** Every uncertain part, in reading order. */
export function regionsOf(transcription: Transcription): Region[] {
	const regions: Region[] = [];
	const add = (path: string, cell: Cell | null) => {
		if (cell?.uncertain) {
			regions.push({ path, page: cell.page, box: cell.box, text: cell.text });
		}
	};
	if (transcription.kind === 'steps') {
		transcription.steps.forEach((cell, index) => add(`step:${index}`, cell));
	} else {
		add('answer', transcription.answer);
	}
	transcription.matrix.forEach((row, r) => row.forEach((cell, c) => add(`cell:${r}:${c}`, cell)));
	for (const [id, cell] of Object.entries(transcription.gaps)) add(`gap:${id}`, cell);
	add('code', transcription.code);
	return regions;
}

/** What an answer input is filled with before the learner has looked at it. */
export type AnswerDraft =
	| { kind: 'math'; latex: string }
	| { kind: 'matrix'; rows: string[][] }
	| { kind: 'steps'; lines: string[] }
	| { kind: 'gaps'; values: Record<string, string> }
	| { kind: 'code'; text: string };

export function draftOf(transcription: Transcription): AnswerDraft {
	switch (transcription.kind) {
		case 'formula':
		case 'set':
			return { kind: 'math', latex: transcription.answer?.text ?? '' };
		case 'matrix':
			return { kind: 'matrix', rows: transcription.matrix.map((row) => row.map((c) => c.text)) };
		case 'steps':
			return { kind: 'steps', lines: transcription.steps.map((cell) => cell.text) };
		case 'gaps':
			return {
				kind: 'gaps',
				values: Object.fromEntries(
					Object.entries(transcription.gaps).map(([id, cell]) => [id, cell.text])
				)
			};
		case 'code':
			return { kind: 'code', text: transcription.code?.text ?? '' };
	}
}

/** The reading as text, kept in `attempt_asset.transcription_md` for the appeal. */
export function transcriptionMd(transcription: Transcription): string {
	const draft = draftOf(transcription);
	switch (draft.kind) {
		case 'math':
			return draft.latex === '' ? '' : `$${draft.latex}$`;
		case 'matrix':
			return draft.rows.length === 0
				? ''
				: `$\\begin{pmatrix} ${draft.rows.map((row) => row.join(' & ')).join(' \\\\ ')} \\end{pmatrix}$`;
		case 'steps':
			return draft.lines.map((line) => `$${line}$`).join('\n\n');
		case 'gaps':
			return Object.entries(draft.values)
				.map(([id, text]) => `${id}: ${text}`)
				.join('\n');
		case 'code':
			return draft.text === '' ? '' : `\`\`\`\n${draft.text}\n\`\`\``;
	}
}

/** Latex with the writing habits that do not change its meaning removed, for comparing two readings. */
export function canonicalLatex(latex: string): string {
	return latex
		.replace(/\\(?:left|right|displaystyle|textstyle|!|,|;|:|\s)/g, '')
		.replace(/\\[dt]frac/g, '\\frac')
		.replace(/\s+/g, '');
}
