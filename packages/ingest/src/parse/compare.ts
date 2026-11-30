/**
 * Comparing a parse with a reference text: the measure of docs 12 for parsing, "share of
 * fixture pages whose formulas match the reference text". A page needs manual correction
 * when a formula is missing, wrong or invented, or when the words around them differ much.
 */

const displayMath = /\$\$([\s\S]+?)\$\$/g;
const inlineMath = /(?<![\\$])\$([^$\n]+?)\$/g;

/** A formula without the spelling choices that do not change what it says. */
export function normaliseFormula(latex: string): string {
	return latex
		.replace(/(?<!\\)\\(?:left|right|,|;|!| |displaystyle|mathrm|operatorname)/g, '')
		.replace(/\\(?:dfrac|tfrac)/g, '\\frac')
		.replace(/\\(?:begin|end)\{[bpvBV]?matrix\}/g, (m) => (m.includes('begin') ? '[' : ']'))
		.replace(/[\s{}]+/g, '')
		.trim();
}

export function extractFormulas(markdown: string): string[] {
	const found: string[] = [];
	const rest = markdown.replace(displayMath, (_all, body: string) => {
		found.push(normaliseFormula(body));
		return ' ';
	});
	for (const match of rest.matchAll(inlineMath)) found.push(normaliseFormula(match[1]!));
	return found.filter((formula) => formula !== '');
}

/** The words of the prose of a page: formulas removed, markup removed, lower case. */
export function proseWords(markdown: string): string[] {
	return markdown
		.replace(displayMath, ' ')
		.replace(inlineMath, ' ')
		.replace(/[*_#`>|~-]+/g, ' ')
		.toLocaleLowerCase('de')
		.split(/[^\p{L}\p{N}]+/u)
		.filter((word) => word.length > 0);
}

function multiset(items: readonly string[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
	return counts;
}

function overlap(a: readonly string[], b: readonly string[]): number {
	const left = multiset(a);
	let common = 0;
	for (const [item, count] of multiset(b)) common += Math.min(count, left.get(item) ?? 0);
	return common;
}

/** F1 of two bags of items; 1 when both are empty. */
export function bagF1(parsed: readonly string[], reference: readonly string[]): number {
	if (parsed.length === 0 && reference.length === 0) return 1;
	const common = overlap(parsed, reference);
	if (common === 0) return 0;
	const precision = common / parsed.length;
	const recall = common / reference.length;
	return (2 * precision * recall) / (precision + recall);
}

export interface PageComparison {
	/** Formulas of the reference found in the parse, as a share. */
	formulaRecall: number;
	formulaPrecision: number;
	wordF1: number;
	needsCorrection: boolean;
}

export const WORD_F1_LIMIT = 0.9;

/** Compares one page. A page needs correction when any formula differs or the prose is too far off. */
export function comparePage(parsed: string, reference: string): PageComparison {
	const parsedFormulas = extractFormulas(parsed);
	const referenceFormulas = extractFormulas(reference);
	const common = overlap(parsedFormulas, referenceFormulas);
	const formulaRecall = referenceFormulas.length === 0 ? 1 : common / referenceFormulas.length;
	const formulaPrecision = parsedFormulas.length === 0 ? 1 : common / parsedFormulas.length;
	const wordF1 = bagF1(proseWords(parsed), proseWords(reference));
	return {
		formulaRecall,
		formulaPrecision,
		wordF1,
		needsCorrection: formulaRecall < 1 || formulaPrecision < 1 || wordF1 < WORD_F1_LIMIT
	};
}

export interface ParseEvaluation {
	pages: number;
	needingCorrection: number;
	/** Share of pages needing manual correction. */
	share: number;
	perPage: (PageComparison & { page: number })[];
}

export function evaluateParse(
	parsedPages: readonly string[],
	referencePages: readonly string[]
): ParseEvaluation {
	if (parsedPages.length !== referencePages.length)
		throw new RangeError('The parse and the reference must have the same number of pages');
	const perPage = referencePages.map((reference, index) => ({
		page: index + 1,
		...comparePage(parsedPages[index]!, reference)
	}));
	const needingCorrection = perPage.filter((page) => page.needsCorrection).length;
	return {
		pages: perPage.length,
		needingCorrection,
		share: perPage.length === 0 ? 0 : needingCorrection / perPage.length,
		perPage
	};
}
