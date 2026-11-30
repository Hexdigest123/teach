/**
 * Decides whether the text layer of a PDF page can be used as it is. A layer that carries
 * mathematics is not trustworthy: PDFium returns matrices as loose lines, subscripts and
 * exponents on the baseline, and negations as a combining slash after the sign. Such a page
 * goes to the vision slot, which reads the page image and writes LaTeX.
 */

export interface TextLayerAssessment {
	/** Count of characters that belong to mathematics rather than prose. */
	mathCharacters: number;
	/** Share of the page's characters that are mathematical. */
	mathDensity: number;
	/** Short lines of one or two characters: what a flattened matrix or fraction leaves. */
	fragmentLines: number;
	characters: number;
	/** True when the text layer should not be trusted and the image is read instead. */
	needsVision: boolean;
	reason: 'no_text' | 'formulas' | 'garbled' | 'plain';
}

// Greek, operators, arrows, relations, super- and subscripts, combining marks, private use.
const mathCharacter = /[Ͱ-Ͽ←-⇿∀-⋿⁰-₟⟀-⟯⦀-⧿⨀-⫿×±·−√∑∫∂∇]|\p{M}/gu;
const privateUse = /[-�]/gu;

export function assessTextLayer(text: string): TextLayerAssessment {
	const characters = text.replace(/\s+/g, '').length;
	if (characters < 40)
		return {
			mathCharacters: 0,
			mathDensity: 0,
			fragmentLines: 0,
			characters,
			needsVision: true,
			reason: 'no_text'
		};
	const mathCharacters = (text.match(mathCharacter) ?? []).length;
	const garbled = (text.match(privateUse) ?? []).length;
	const lines = text.split('\n').map((line) => line.trim());
	const fragmentLines = lines.filter((line) => line.length > 0 && line.length <= 2).length;
	const mathDensity = mathCharacters / characters;
	if (garbled / characters > 0.02)
		return {
			mathCharacters,
			mathDensity,
			fragmentLines,
			characters,
			needsVision: true,
			reason: 'garbled'
		};
	const formulas = mathCharacters >= 3 || mathDensity > 0.01 || fragmentLines >= 4;
	return {
		mathCharacters,
		mathDensity,
		fragmentLines,
		characters,
		needsVision: formulas,
		reason: formulas ? 'formulas' : 'plain'
	};
}

/** A first Markdown from a plain text layer: lines joined into paragraphs at blank lines. */
export function textLayerToMarkdown(text: string): string {
	const paragraphs: string[] = [];
	let current: string[] = [];
	const flush = () => {
		if (current.length > 0) paragraphs.push(current.join(' ').replace(/\s+/g, ' ').trim());
		current = [];
	};
	for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
		const line = raw.trim();
		if (line === '') flush();
		else current.push(line);
	}
	flush();
	return paragraphs.join('\n\n');
}
