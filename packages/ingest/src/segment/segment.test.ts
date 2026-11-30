import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { latexToMarkdown, paginate } from '../parse/text-formats';
import { segmentPages } from './segment';

describe('segmentPages', () => {
	it('types chunks by their label and keeps the pages they stand on', () => {
		const chunks = segmentPages([
			{
				number: 1,
				markdown:
					'## Intro\n\nSome running words.\n\n**Definition 1 (Eigenvalue).** A number is one.\n\n**Theorem 1.** It holds.'
			},
			{ number: 2, markdown: '**Example 2.** Take a matrix.\n\nMore words after.' }
		]);
		expect(chunks.map((c) => [c.kind, c.pageFrom, c.pageTo])).toEqual([
			['text', 1, 1],
			['definition', 1, 1],
			['theorem', 1, 1],
			['example', 2, 2],
			['text', 2, 2]
		]);
		expect(chunks.map((c) => c.ordinal)).toEqual([1, 2, 3, 4, 5]);
	});

	it('lets a labelled heading run to the next heading, over pages', () => {
		const chunks = segmentPages([
			{ number: 1, markdown: '## Task 2 (6 points)\n\nLet B be a matrix.' },
			{ number: 2, markdown: 'a) Determine the polynomial.\n\n## Task 3 (5 points)\n\nDecide.' }
		]);
		expect(chunks).toHaveLength(2);
		expect(chunks[0]).toMatchObject({ kind: 'task', pageFrom: 1, pageTo: 2 });
		expect(chunks[0]!.contentMd).toContain('a) Determine');
		expect(chunks[1]!.kind).toBe('task');
	});

	it('knows the German labels and solutions', () => {
		const chunks = segmentPages([
			{ number: 1, markdown: '## Aufgabe 1\n\nBerechne.\n\n## Lösung 1\n\nEs ist 3.' }
		]);
		expect(chunks.map((c) => c.kind)).toEqual(['task', 'solution']);
	});

	it('cuts a long run of text and keeps every piece within the limit', () => {
		const paragraph = 'word '.repeat(150).trim();
		const chunks = segmentPages([
			{ number: 1, markdown: Array.from({ length: 12 }, () => paragraph).join('\n\n') }
		]);
		expect(chunks.length).toBeGreaterThan(1);
		for (const chunk of chunks) expect(chunk.contentMd.length).toBeLessThanOrEqual(2600);
	});

	it('does not split inside a code fence and hashes by content', () => {
		const a = segmentPages([{ number: 1, markdown: '```python\nx = 1\n\ny = 2\n```' }]);
		expect(a).toHaveLength(1);
		const b = segmentPages([{ number: 1, markdown: '```python\nx = 1\n\ny = 2\n```' }]);
		expect(b[0]!.contentHash).toBe(a[0]!.contentHash);
	});

	it('segments the fixture lecture into its four definitions, four theorems and three examples', () => {
		const tex = readFileSync(
			new URL('../../fixtures/linear-algebra/lecture.tex', import.meta.url),
			'utf8'
		);
		const pages = paginate(latexToMarkdown(tex)).map((markdown, i) => ({
			number: i + 1,
			markdown
		}));
		const kinds = segmentPages(pages).map((c) => c.kind);
		const count = (k: string) => kinds.filter((x) => x === k).length;
		expect([count('definition'), count('theorem'), count('example')]).toEqual([4, 4, 3]);
	});
});
