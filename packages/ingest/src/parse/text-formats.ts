import { REVIEW_THRESHOLD, type ParsedDocument, type ParsedPage } from './types';

/** Parsers for the formats that need no model: Markdown, LaTeX, notebooks, code and data. */

export const DIRECT_PARSER = { parser: 'direct', parserVersion: '1' } as const;

/** A page of a text document is about this many characters, cut at a blank line. */
export const PAGE_CHARACTERS = 3000;

function directPage(number: number, markdown: string): ParsedPage {
	return {
		number,
		markdown,
		confidence: 1,
		method: 'direct',
		textLayer: null,
		needsReview: 1 < REVIEW_THRESHOLD,
		imageKey: null
	};
}

function document(pages: string[]): ParsedDocument {
	const kept = pages.filter((page) => page.trim() !== '');
	return {
		...DIRECT_PARSER,
		pages: (kept.length > 0 ? kept : ['']).map((markdown, index) =>
			directPage(index + 1, markdown.trim())
		)
	};
}

/** Cuts text into pages at blank lines, not inside a code fence. A form feed or a `\newpage` ends a page. */
export function paginate(markdown: string, limit = PAGE_CHARACTERS): string[] {
	const pages: string[] = [];
	let current: string[] = [];
	let length = 0;
	let fenced = false;
	const flush = () => {
		if (current.length > 0) pages.push(current.join('\n'));
		current = [];
		length = 0;
	};
	for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
		if (line.includes('\f') || line.trim() === '\\newpage') {
			flush();
			continue;
		}
		if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
		current.push(line);
		length += line.length + 1;
		if (!fenced && line.trim() === '' && length >= limit) flush();
	}
	flush();
	return pages;
}

export function parseMarkdown(text: string): ParsedDocument {
	return document(paginate(text));
}

const sectionCommands: [RegExp, string][] = [
	[/\\section\*?\{([^}]*)\}/g, '## $1'],
	[/\\subsection\*?\{([^}]*)\}/g, '### $1'],
	[/\\subsubsection\*?\{([^}]*)\}/g, '#### $1'],
	[/\\chapter\*?\{([^}]*)\}/g, '# $1']
];

/**
 * LaTeX source as Markdown with the mathematics left alone: the body between
 * `\begin{document}` and `\end{document}`, sections as headings, bold and italic as
 * Markdown, comments and layout commands removed, `\[ \]` and `\( \)` as dollar signs.
 */
export function latexToMarkdown(source: string): string {
	const begin = source.indexOf('\\begin{document}');
	const end = source.lastIndexOf('\\end{document}');
	let body =
		begin >= 0
			? source.slice(begin + '\\begin{document}'.length, end >= 0 ? end : undefined)
			: source;
	body = body.replace(/(^|[^\\])%.*$/gm, '$1');
	for (const [pattern, replacement] of sectionCommands) body = body.replace(pattern, replacement);
	body = body
		.replace(/\\textbf\{([^{}]*)\}/g, '**$1**')
		.replace(/\\(?:textit|emph)\{([^{}]*)\}/g, '*$1*')
		.replace(/\\texttt\{([^{}]*)\}/g, '`$1`')
		.replace(/\\\[([\s\S]*?)\\\]/g, (_all, math: string) => `$$${math.trim()}$$`)
		.replace(/\\\(([\s\S]*?)\\\)/g, (_all, math: string) => `$${math.trim()}$`)
		.replace(
			/\\(?:label|vspace|hspace|noindent|centering|medskip|bigskip|smallskip)\*?(?:\{[^}]*\})?/g,
			''
		)
		.replace(/\\(?:maketitle|clearpage|pagebreak)\b/g, '\\newpage')
		.replace(/\n{3,}/g, '\n\n');
	return body.trim();
}

export function parseLatex(source: string): ParsedDocument {
	return document(paginate(latexToMarkdown(source)));
}

interface NotebookCell {
	cell_type?: unknown;
	source?: unknown;
}

function cellText(source: unknown): string {
	if (Array.isArray(source)) return source.filter((line) => typeof line === 'string').join('');
	return typeof source === 'string' ? source : '';
}

/** A notebook: text cells as they are, code cells as fenced Python. Outputs are not read. */
export function parseNotebook(json: string): ParsedDocument {
	const parsed: unknown = JSON.parse(json);
	const cells = (parsed as { cells?: NotebookCell[] }).cells;
	if (!Array.isArray(cells)) throw new Error('The notebook has no cells');
	const blocks = cells.flatMap((cell) => {
		const text = cellText(cell.source).trimEnd();
		if (text === '') return [];
		if (cell.cell_type === 'code') return ['```python\n' + text + '\n```'];
		if (cell.cell_type === 'markdown') return [text];
		return [];
	});
	return document(paginate(blocks.join('\n\n')));
}

/** Source code as one fenced code block per page, cut at a blank line. */
export function parseCode(source: string, language: string): ParsedDocument {
	const lines = source.replace(/\r\n?/g, '\n').trimEnd().split('\n');
	const pages: string[] = [];
	let current: string[] = [];
	let length = 0;
	const fence = () => '```' + language + '\n' + current.join('\n').trimEnd() + '\n```';
	for (const line of lines) {
		current.push(line);
		length += line.length + 1;
		if (length >= PAGE_CHARACTERS && line.trim() === '') {
			pages.push(fence());
			current = [];
			length = 0;
		}
	}
	if (current.some((line) => line.trim() !== '')) pages.push(fence());
	return document(pages);
}

/** A Python file as one fenced code block per page, so that docstrings stay with their code. */
export function parsePython(source: string): ParsedDocument {
	return parseCode(source, 'python');
}

/** The most lines of a data file that the pipeline reads. */
export const DATA_PREVIEW_LINES = 30;

/**
 * A data file of an exercise (a CSV table, a JSON document) as one page: its first lines, which
 * say what the columns or fields are, and how much was left out. The numbers themselves teach
 * nothing and would only fill the chunks and the prompts.
 */
export function parseData(
	source: string,
	format: 'csv' | 'json',
	language: string
): ParsedDocument {
	let body = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
	if (format === 'json') body = JSON.stringify(JSON.parse(body), null, 2);
	const lines = body.trimEnd().split('\n');
	const shown: string[] = [];
	let length = 0;
	for (const line of lines) {
		if (shown.length >= DATA_PREVIEW_LINES || length + line.length > PAGE_CHARACTERS) break;
		shown.push(line);
		length += line.length + 1;
	}
	if (shown.length === 0) shown.push(lines[0]!.slice(0, PAGE_CHARACTERS));
	const block = '```' + format + '\n' + shown.join('\n') + '\n```';
	if (shown.length === lines.length && shown[0] === lines[0]) return document([block]);
	const note = language.startsWith('de')
		? `Vorschau: die ersten ${shown.length} von ${lines.length} Zeilen.`
		: `Preview: the first ${shown.length} of ${lines.length} lines.`;
	return document([`${block}\n\n${note}`]);
}
