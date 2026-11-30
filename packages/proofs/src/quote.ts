/** A quote shorter than this proves nothing about the answer. */
export const MIN_QUOTE_CHARS = 3;

export interface Located {
	/** Offsets into the original text, end exclusive. */
	start: number;
	end: number;
}

interface Collapsed {
	text: string;
	/** For each character of `text`, where it starts in the original. */
	origin: number[];
	/** Where the original ends, for the end offset of a match. */
	ends: number[];
}

/** Whitespace runs become one space, so that a quote may span a line break. Nothing else changes. */
function collapse(text: string): Collapsed {
	const out: string[] = [];
	const origin: number[] = [];
	const ends: number[] = [];
	let index = 0;
	while (index < text.length) {
		const char = text[index]!;
		if (/\s/.test(char)) {
			let end = index + 1;
			while (end < text.length && /\s/.test(text[end]!)) end += 1;
			out.push(' ');
			origin.push(index);
			ends.push(end);
			index = end;
		} else {
			out.push(char);
			origin.push(index);
			ends.push(index + 1);
			index += 1;
		}
	}
	return { text: out.join(''), origin, ends };
}

/**
 * Finds a quote in the learner's text, character for character apart from runs of whitespace.
 * Case, punctuation and formulas must match exactly. The model never decides this: a quote it
 * invented, shortened or tidied up is not found. Null when it is not there, or too short.
 */
export function locateQuote(answer: string, quote: string | null | undefined): Located | null {
	if (typeof quote !== 'string') return null;
	const wanted = collapse(quote.trim()).text;
	if (wanted.replace(/\s+/g, '').length < MIN_QUOTE_CHARS) return null;
	const haystack = collapse(answer);
	const at = haystack.text.indexOf(wanted);
	if (at < 0) return null;
	const last = at + wanted.length - 1;
	return { start: haystack.origin[at]!, end: haystack.ends[last]! };
}

/** True when the quote is a verbatim passage of the answer. */
export const isVerbatim = (answer: string, quote: string | null | undefined): boolean =>
	locateQuote(answer, quote) !== null;
