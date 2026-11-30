/** How a page's Markdown came about. */
export type ParseMethod =
	/** Read directly from a text format (Markdown, LaTeX, notebook, code). */
	| 'direct'
	/** The text layer of a PDF, used where it has no formulas to get wrong. */
	| 'text-layer'
	/** Transcribed from the page image by the vision slot. */
	| 'vision';

export interface ParsedPage {
	/** From 1. */
	number: number;
	markdown: string;
	/** 0 to 1: how far the page can be trusted. Below `REVIEW_THRESHOLD` it is marked for the parse preview. */
	confidence: number;
	method: ParseMethod;
	/** The text layer, kept next to a vision transcription so that the preview can show both. */
	textLayer: string | null;
	/** A page needing a look in the parse preview. */
	needsReview: boolean;
	/** The key of the page image in storage, when the page has one. */
	imageKey: string | null;
}

export const REVIEW_THRESHOLD = 0.7;

/** What a parse adapter returns for one document. */
export interface ParsedDocument {
	pages: ParsedPage[];
	/** The adapter's name and version, which are stored on the document. */
	parser: string;
	parserVersion: string;
}

/** The page of a PDF as the rasteriser delivers it. */
export interface RasterPage {
	number: number;
	text: string;
	/** PNG bytes. */
	image: Uint8Array;
}

/** Reads the pages of a PDF without a model. The real one runs `services/parser`. */
export interface PdfReader {
	readonly name: string;
	readonly version: string;
	read(pdf: Uint8Array): Promise<RasterPage[]>;
}

/** Turns a page image into Markdown with LaTeX. The real one calls the vision slot of the gateway. */
export interface PageTranscriber {
	transcribe(input: {
		image: Uint8Array;
		pageNumber: number;
		textLayer: string;
		language: string;
	}): Promise<{ markdown: string; legible: boolean }>;
}
