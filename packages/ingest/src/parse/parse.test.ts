import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ModelFailure } from '../model';
import { comparePage, evaluateParse } from './compare';
import { createPdfiumReader } from './pdfium';
import { parseFile } from './index';
import { parsePdf, type PdfParseOptions } from './pdf';
import { assessTextLayer } from './text-layer';
import { latexToMarkdown, paginate, parseNotebook, parsePython } from './text-formats';
import type { PageTranscriber, PdfReader, RasterPage } from './types';

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const prose =
	'The characteristic polynomial is formed from the matrix and the identity matrix, and its roots are what we are after in this chapter.';

function reader(pages: string[]): PdfReader {
	return {
		name: 'fake',
		version: '0',
		read: () =>
			Promise.resolve(pages.map((text, i): RasterPage => ({ number: i + 1, text, image: png })))
	};
}

const options = (extra: Partial<PdfParseOptions> = {}): PdfParseOptions => ({
	reader: reader([]),
	language: 'en',
	storeImage: (n: number) => Promise.resolve(`pages/${n}.png`),
	...extra
});

describe('the text layer of a PDF page', () => {
	it('is used for plain prose and not for a page with formulas, fragments, garbage or nothing', () => {
		expect(assessTextLayer(prose).needsVision).toBe(false);
		expect(assessTextLayer(`${prose}\nA v = λ v with λ ∈ ℝ`).needsVision).toBe(true);
		expect(assessTextLayer(`${prose}\n1\n2\n0\n3\n`).reason).toBe('formulas');
		expect(assessTextLayer(`${prose}${'\uE001'.repeat(10)}`).reason).toBe('garbled');
		expect(assessTextLayer('  ').reason).toBe('no_text');
	});
});

describe('parsePdf', () => {
	it('keeps a plain page as it is and sends a formula page to the vision model', async () => {
		const asked: number[] = [];
		const transcriber: PageTranscriber = {
			transcribe: ({ pageNumber }) => {
				asked.push(pageNumber);
				return Promise.resolve({ markdown: 'Let $A v = \\lambda v$.', legible: true });
			}
		};
		const progress: number[] = [];
		const parsed = await parsePdf(
			new Uint8Array(),
			options({
				reader: reader([prose, `${prose} λ ∈ ℝ`]),
				transcriber,
				onPage: (n: number) => void progress.push(n)
			})
		);
		expect(asked).toEqual([2]);
		expect(parsed.pages.map((p) => [p.method, p.needsReview])).toEqual([
			['text-layer', false],
			['vision', false]
		]);
		expect(parsed.pages[1]).toMatchObject({
			markdown: 'Let $A v = \\lambda v$.',
			imageKey: 'pages/2.png'
		});
		expect(progress).toEqual([1, 2]);
		expect(parsed.parser).toBe('fake');
	});

	it('marks a page the model cannot read and a page the model failed on', async () => {
		const failing: PageTranscriber = {
			transcribe: ({ pageNumber }) =>
				pageNumber === 1
					? Promise.resolve({ markdown: '??', legible: false })
					: Promise.reject(new ModelFailure('transient', 'provider_error', 'down'))
		};
		const parsed = await parsePdf(
			new Uint8Array(),
			options({
				reader: reader([`${prose} λ ∈ ℝ with A v = λ v`, `${prose} λ ∈ ℝ with A v = λ v`]),
				transcriber: failing
			})
		);
		expect(parsed.pages.map((p) => [p.needsReview, p.method])).toEqual([
			[true, 'vision'],
			[true, 'text-layer']
		]);
	});

	it('marks every formula page when there is no vision model', async () => {
		const parsed = await parsePdf(
			new Uint8Array(),
			options({ reader: reader([`${prose} λ ∈ ℝ`]) })
		);
		expect(parsed.pages[0]).toMatchObject({ needsReview: true, method: 'text-layer' });
	});

	it('stops when the budget is reached instead of hiding it', async () => {
		const budget: PageTranscriber = {
			transcribe: () => Promise.reject(new ModelFailure('budget', 'budget_reached', 'limit'))
		};
		await expect(
			parsePdf(
				new Uint8Array(),
				options({ reader: reader([`${prose} λ ∈ ℝ with A v = λ v`]), transcriber: budget })
			)
		).rejects.toMatchObject({ kind: 'budget' });
	});
});

describe('the text formats', () => {
	const pdf = options({ reader: reader([]) });

	it('reads Markdown and LaTeX directly, mathematics untouched', async () => {
		const md = await parseFile(
			{ mime: 'text/markdown', filename: 'a.md', bytes: new TextEncoder().encode('# T\n\n$x^2$') },
			pdf
		);
		expect(md.pages[0]).toMatchObject({
			method: 'direct',
			needsReview: false,
			markdown: '# T\n\n$x^2$'
		});
		const tex = latexToMarkdown(
			'\\documentclass{article}\\begin{document}\\section*{Eigen}\\textbf{Definition 1.} Let $A$ be a matrix. % comment\n\\[ A v = \\lambda v \\]\n\\end{document}'
		);
		expect(tex).toContain('## Eigen');
		expect(tex).toContain('**Definition 1.**');
		expect(tex).toContain('$$A v = \\lambda v$$');
		expect(tex).not.toContain('comment');
	});

	it('splits at \\newpage', () => {
		expect(paginate('one\n\\newpage\ntwo')).toEqual(['one', 'two']);
	});

	it('reads a notebook as text and fenced code, and a Python file as code with its docstrings', () => {
		const notebook = JSON.stringify({
			cells: [
				{ cell_type: 'markdown', source: ['# Title\n', 'Words'] },
				{ cell_type: 'code', source: 'x = 1', outputs: [{ text: 'SECRET' }] }
			]
		});
		const parsed = parseNotebook(notebook);
		expect(parsed.pages[0]!.markdown).toBe('# Title\nWords\n\n```python\nx = 1\n```');
		expect(parsed.pages[0]!.markdown).not.toContain('SECRET');
		expect(() => parseNotebook('{}')).toThrow();
		expect(parsePython('def f():\n    """Doc."""\n    return 1\n').pages[0]!.markdown).toContain(
			'"""Doc."""'
		);
	});

	it('refuses a type it has no parser for', async () => {
		await expect(
			parseFile({ mime: 'application/zip', filename: 'a.zip', bytes: new Uint8Array() }, pdf)
		).rejects.toThrow();
	});
});

describe('comparing a parse with its reference', () => {
	it('accepts spelling differences of a formula and flags a changed number or a missing one', () => {
		const reference = 'Let $A = \\begin{pmatrix} 2 & 1 \\\\ 0 & 3 \\end{pmatrix}$ be given.';
		expect(
			comparePage('Let $A=\\begin{bmatrix}2&1\\\\0&3\\end{bmatrix}$ be given.', reference)
				.needsCorrection
		).toBe(false);
		expect(
			comparePage('Let $A = \\begin{pmatrix} 2 & 1 \\\\ 0 & 4 \\end{pmatrix}$ be given.', reference)
				.needsCorrection
		).toBe(true);
		expect(comparePage('Let A be given.', reference).formulaRecall).toBe(0);
	});

	it('counts the share of pages needing correction', () => {
		const result = evaluateParse(['a b c', 'x $y$'], ['a b c', 'x $z$']);
		expect(result).toMatchObject({ pages: 2, needingCorrection: 1, share: 0.5 });
		expect(() => evaluateParse(['a'], [])).toThrow();
	});
});

const uvAvailable = (() => {
	try {
		execFileSync('uv', ['--version'], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
})();

describe.skipIf(!uvAvailable)('the PDFium reader of services/parser', () => {
	it('reads the three pages of the fixture lecture and renders them', async () => {
		const pdfReader = await createPdfiumReader();
		const pages = await pdfReader.read(
			new Uint8Array(
				readFileSync(new URL('../../fixtures/linear-algebra/lecture.pdf', import.meta.url))
			)
		);
		expect(pdfReader.version).toMatch(/^pypdfium2-/);
		expect(pages.map((p) => p.number)).toEqual([1, 2, 3]);
		expect(pages[0]!.text).toContain('Eigenvalues of small matrices');
		expect(Array.from(pages[0]!.image.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
		// Every page of the lecture has formulas, so none can be taken from the text layer.
		expect(pages.every((p) => assessTextLayer(p.text).needsVision)).toBe(true);
	}, 60_000);
});
