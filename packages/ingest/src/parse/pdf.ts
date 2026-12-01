import { ModelFailure } from '../model';
import { assessTextLayer, textLayerToMarkdown } from './text-layer';
import {
	REVIEW_THRESHOLD,
	type PageTranscriber,
	type ParsedDocument,
	type ParsedPage,
	type PdfReader,
	type RasterPage
} from './types';

export interface PdfParseOptions {
	reader: PdfReader;
	/** Absent when no vision slot is wanted: every page then uses its text layer. */
	transcriber?: PageTranscriber;
	language: string;
	/** Stores the page image and returns its key. */
	storeImage(pageNumber: number, png: Uint8Array): Promise<string>;
	/** Called after each page, so that a long document reports progress. */
	onPage?(done: number, total: number): Promise<void> | void;
}

/**
 * Parses a PDF page by page. A page whose text layer is plain prose is taken as it is. A
 * page with formulas, a scan or a broken layer goes to the vision model with its image, and
 * the transcription replaces the layer. Whatever cannot be trusted is marked for the parse
 * preview: a page the model calls illegible, or one that fell back to a layer that is known
 * to be unreliable because the vision model failed. A budget that is reached is not hidden;
 * it stops the parse.
 */
export async function parsePdf(pdf: Uint8Array, options: PdfParseOptions): Promise<ParsedDocument> {
	const raster = await options.reader.read(pdf);
	let done = 0;
	// Every page at once, so that the pages for the vision model go out in one batch; the
	// pages keep the order of the document whatever order their answers come in.
	const pages = await Promise.all(
		raster.map(async (page): Promise<ParsedPage> => {
			const parsed = await parsePage(
				page,
				await options.storeImage(page.number, page.image),
				options
			);
			done += 1;
			await options.onPage?.(done, raster.length);
			return parsed;
		})
	);
	return { pages, parser: options.reader.name, parserVersion: options.reader.version };
}

async function parsePage(
	page: RasterPage,
	imageKey: string,
	options: PdfParseOptions
): Promise<ParsedPage> {
	const assessment = assessTextLayer(page.text);
	const layer = textLayerToMarkdown(page.text);
	const fromLayer = (confidence: number, needsReview: boolean): ParsedPage => ({
		number: page.number,
		markdown: layer,
		confidence,
		method: 'text-layer',
		textLayer: page.text,
		needsReview,
		imageKey
	});
	if (!assessment.needsVision) return fromLayer(0.9, false);
	if (!options.transcriber) return fromLayer(0.4, true);
	try {
		const result = await options.transcriber.transcribe({
			image: page.image,
			pageNumber: page.number,
			textLayer: page.text,
			language: options.language
		});
		const confidence = result.legible ? 0.85 : 0.4;
		return {
			number: page.number,
			markdown: result.markdown.trim(),
			confidence,
			method: 'vision',
			textLayer: page.text,
			needsReview: confidence < REVIEW_THRESHOLD,
			imageKey
		};
	} catch (error) {
		if (error instanceof ModelFailure && error.kind === 'budget') throw error;
		if (!(error instanceof ModelFailure)) throw error;
		return fromLayer(0.3, true);
	}
}
