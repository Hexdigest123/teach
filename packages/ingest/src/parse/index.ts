import {
	parseCode,
	parseData,
	parseLatex,
	parseMarkdown,
	parseNotebook,
	parsePython
} from './text-formats';
import { parsePdf, type PdfParseOptions } from './pdf';
import type { ParsedDocument } from './types';

export { comparePage, evaluateParse, extractFormulas, normaliseFormula } from './compare';
export type { PageComparison, ParseEvaluation } from './compare';
export { createPdfiumReader } from './pdfium';
export { parsePdf } from './pdf';
export type { PdfParseOptions } from './pdf';
export { assessTextLayer, textLayerToMarkdown } from './text-layer';
export { latexToMarkdown, paginate } from './text-formats';
export { visionTranscriber } from './vision';
export { REVIEW_THRESHOLD } from './types';
export type {
	PageTranscriber,
	ParsedDocument,
	ParsedPage,
	ParseMethod,
	PdfReader,
	RasterPage
} from './types';

/** The kind of parse a file gets, from the type the upload sniffed and the name. */
export type ParseFormat =
	'pdf' | 'image' | 'latex' | 'markdown' | 'notebook' | 'python' | 'text' | 'yaml' | 'csv' | 'json';

export function formatOf(mime: string, filename: string): ParseFormat | undefined {
	const name = filename.toLocaleLowerCase('en');
	if (mime === 'application/pdf') return 'pdf';
	if (mime === 'image/png' || mime === 'image/jpeg') return 'image';
	if (name.endsWith('.tex')) return 'latex';
	if (name.endsWith('.md') || name.endsWith('.markdown')) return 'markdown';
	if (name.endsWith('.ipynb')) return 'notebook';
	if (name.endsWith('.py')) return 'python';
	if (name.endsWith('.txt')) return 'text';
	if (name.endsWith('.yml') || name.endsWith('.yaml')) return 'yaml';
	if (name.endsWith('.csv')) return 'csv';
	if (name.endsWith('.json')) return 'json';
	return undefined;
}

export interface ParseInput {
	mime: string;
	filename: string;
	bytes: Uint8Array;
}

/**
 * The parse adapter of a file type. Text formats are read directly, a data file as a short
 * preview; a PDF page by page with the vision model for formulas; an image is a one-page
 * document read by the vision model. A zip never gets here: the upload unpacks it.
 */
export async function parseFile(input: ParseInput, pdf: PdfParseOptions): Promise<ParsedDocument> {
	const format = formatOf(input.mime, input.filename);
	const text = () => new TextDecoder('utf-8', { fatal: false }).decode(input.bytes);
	switch (format) {
		case 'pdf':
			return parsePdf(input.bytes, pdf);
		case 'image':
			return parseImage(input, pdf);
		case 'latex':
			return parseLatex(text());
		case 'markdown':
			return parseMarkdown(text());
		case 'notebook':
			return parseNotebook(text());
		case 'python':
			return parsePython(text());
		case 'text':
			return parseMarkdown(text());
		case 'yaml':
			return parseCode(text(), 'yaml');
		case 'csv':
		case 'json':
			return parseData(text(), format, pdf.language);
		default:
			throw new Error(`No parser for ${input.mime}`);
	}
}

async function parseImage(input: ParseInput, options: PdfParseOptions): Promise<ParsedDocument> {
	const imageKey = await options.storeImage(1, input.bytes);
	const empty = {
		number: 1,
		textLayer: null,
		imageKey,
		method: 'vision' as const
	};
	if (!options.transcriber) {
		return {
			parser: 'vision',
			parserVersion: '1',
			pages: [{ ...empty, markdown: '', confidence: 0, needsReview: true }]
		};
	}
	const result = await options.transcriber.transcribe({
		image: input.bytes,
		pageNumber: 1,
		textLayer: '',
		language: options.language
	});
	const confidence = result.legible ? 0.85 : 0.4;
	await options.onPage?.(1, 1);
	return {
		parser: 'vision',
		parserVersion: '1',
		pages: [
			{ ...empty, markdown: result.markdown.trim(), confidence, needsReview: confidence < 0.7 }
		]
	};
}
