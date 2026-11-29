import fc from 'fast-check';
import type { Element, Nodes } from 'hast';
import { fromHtml } from 'hast-util-from-html';
import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown';

interface Found {
	element: Element;
	/** True for everything KaTeX generated. */
	inFormula: boolean;
}

function classes(element: Element): string[] {
	const value = element.properties.className;
	return Array.isArray(value) ? value.map(String) : [];
}

function text(node: Nodes): string {
	if (node.type === 'text') return node.value;
	return 'children' in node ? node.children.map(text).join('') : '';
}

function walk(node: Nodes, inFormula: boolean, found: Found[]): void {
	if (node.type === 'element') {
		inFormula ||= classes(node).some((name) => name === 'katex' || name === 'katex-error');
		found.push({ element: node, inFormula });
	}
	if ('children' in node) for (const child of node.children) walk(child, inFormula, found);
}

function parse(html: string): Found[] {
	const found: Found[] = [];
	walk(fromHtml(html, { fragment: true }), false, found);
	return found;
}

const render = (source: string) => parse(renderMarkdown(source, 'de'));
const tagsOf = (found: Found[]) => found.map(({ element }) => element.tagName);
const withClass = (found: Found[], name: string) =>
	found.filter(({ element }) => classes(element).includes(name)).map(({ element }) => element);
const named = (found: Found[], tagName: string) =>
	found.filter(({ element }) => element.tagName === tagName).map(({ element }) => element);

describe('formulas', () => {
	it('renders an inline formula with MathML that carries its source', () => {
		const found = render('Sei $a^2 + b^2 = c^2$ gegeben.');
		expect(withClass(found, 'katex')).toHaveLength(1);
		expect(withClass(found, 'katex-display')).toHaveLength(0);
		expect(named(found, 'math')).toHaveLength(1);
		expect(named(found, 'annotation').map(text)).toEqual(['a^2 + b^2 = c^2']);
		expect(tagsOf(found)[0]).toBe('p');
	});

	it.each([
		['dollar signs', '$$\n\\int_0^1 x\\,dx = \\tfrac12\n$$'],
		['a fence with the language math', '```math\n\\int_0^1 x\\,dx = \\tfrac12\n```']
	])('renders a display formula written with %s', (_, source) => {
		const found = render(source);
		expect(withClass(found, 'katex-display')).toHaveLength(1);
		expect(named(found, 'math')[0]?.properties.display).toBe('block');
		expect(tagsOf(found)).not.toContain('pre');
	});

	it('renders formulas inside a table', () => {
		const found = render('| a | b |\n| --- | --- |\n| $x$ | $y$ |');
		expect(named(found, 'td')).toHaveLength(2);
		expect(withClass(found, 'katex')).toHaveLength(2);
	});

	it('shows a formula that does not parse as its source and keeps the text around it', () => {
		const html = renderMarkdown('vorher $\\frac{1}{$ nachher', 'de');
		const errors = withClass(parse(html), 'katex-error');
		expect(errors.map(text)).toEqual(['\\frac{1}{']);
		expect(html).toContain('vorher ');
		expect(html).toContain(' nachher');
	});

	it('stops a macro that expands without end', () => {
		const found = render('$\\def\\a{\\a\\a}\\a$');
		expect(withClass(found, 'katex-error')).toHaveLength(1);
	});

	it('does not let a formula create links, classes or images', () => {
		const found = render(
			'$\\href{javascript:alert(1)}{x}$ $\\htmlClass{fixed}{y}$ $\\includegraphics{https://example.org/a.png}$'
		);
		expect(tagsOf(found)).not.toContain('a');
		expect(tagsOf(found)).not.toContain('img');
		expect(withClass(found, 'fixed')).toHaveLength(0);
	});
});

describe('content is data', () => {
	it('drops HTML written into the source', () => {
		const found = render(
			'a <script>alert(1)</script> <b onclick="x()">b</b> <img src=x onerror=alert(1)> c\n\n<div id="main">d</div>'
		);
		expect(tagsOf(found)).toEqual(['p']);
	});

	it('keeps code as text', () => {
		const found = render('```python\nprint("<b>")\n```');
		expect(tagsOf(found)).toEqual(['pre', 'code']);
		expect(named(found, 'code').map(text)).toEqual(['print("<b>")\n']);
	});

	it('removes the target of a link with a scheme that can run code', () => {
		const links = named(
			render('[x](javascript:alert(1)) [y](data:text/html,x) [z](vbscript:x)'),
			'a'
		);
		expect(links.map((link) => link.properties.href)).toEqual([undefined, undefined, undefined]);
	});

	it('keeps ordinary links and tells external ones to send no referrer', () => {
		const links = named(
			render('[a](https://example.org/x) [b](/courses) [c](mailto:a@example.org)'),
			'a'
		);
		expect(links.map((link) => [link.properties.href, link.properties.rel])).toEqual([
			['https://example.org/x', ['noopener', 'noreferrer', 'nofollow']],
			['/courses', undefined],
			['mailto:a@example.org', undefined]
		]);
	});

	it('drops images', () => {
		expect(tagsOf(render('![alt](https://example.org/a.png)'))).not.toContain('img');
	});

	it('moves headings below those of the page', () => {
		const found = render('# A\n\n## B\n\n### C\n\n###### F');
		expect(tagsOf(found)).toEqual(['h3', 'h4', 'h5', 'h6']);
	});

	it('renders tables, struck text and task lists', () => {
		const found = render('| a |\n| --- |\n| 1 |\n\n~~alt~~\n\n- [x] erledigt\n- [ ] offen');
		expect(tagsOf(found)).toEqual(expect.arrayContaining(['table', 'th', 'td', 'del', 'ul', 'li']));
		const boxes = named(found, 'input');
		expect(boxes.map((box) => box.properties.disabled)).toEqual([true, true]);
	});
});

describe('footnotes', () => {
	const source = 'Text[^1] und mehr[^zwei].\n\n[^1]: Die erste.\n\n[^zwei]: Die zweite.';

	it('link to ids that exist, all of them prefixed', () => {
		const found = render(source);
		const ids = found.flatMap(({ element }) =>
			typeof element.properties.id === 'string' ? [element.properties.id] : []
		);
		const targets = named(found, 'a').map((link) => String(link.properties.href));

		expect(targets).toHaveLength(4);
		expect(ids.every((id) => id.startsWith('user-content-'))).toBe(true);
		for (const target of targets) expect(ids).toContain(target.slice(1));
	});

	it.each([
		['de', 'Fußnoten', 'Zurück zum Verweis 1'],
		['en', 'Footnotes', 'Back to reference 1']
	] as const)('are labelled in the language of the content (%s)', (language, title, back) => {
		const found = parse(renderMarkdown(source, language));
		expect(named(found, 'h4').map(text)).toEqual([title]);
		expect(named(found, 'a').map((link) => link.properties.ariaLabel)).toContain(back);
	});
});

describe('any input', () => {
	const fragment = fc.constantFrom(
		'<script>alert(1)</script>',
		'<img src=x onerror=alert(1)>',
		'<svg onload=alert(1)>',
		'<iframe src="https://example.org"></iframe>',
		'<a href="javascript:alert(1)">x</a>',
		'<div id="main" style="position:fixed" onclick="x()">',
		'</div>',
		'<style>*{display:none}</style>',
		'<base href="https://example.org/">',
		'<meta http-equiv="refresh" content="0;url=https://example.org">',
		'<link rel="stylesheet" href="https://example.org/x.css">',
		'<form action="https://example.org"><input name=q><button>ok</button></form>',
		'<object data="x"></object><embed src="x">',
		'[x](javascript:alert(1))',
		'[x](data:text/html,<script>alert(1)</script>)',
		'[x](JaVaScRiPt:alert(1))',
		'![x](https://example.org/x.png)',
		'<https://example.org>',
		'$\\href{javascript:alert(1)}{x}$',
		'$\\htmlData{onclick=x}{y}$',
		'$x^2$',
		'$$',
		'$',
		'`',
		'```',
		'```math',
		'\n\n',
		'\n',
		'<!--',
		'-->',
		'<',
		'>',
		'"',
		"'",
		'&lt;script&gt;',
		'&#x3C;script>',
		'[^1]',
		'[^1]: x',
		'| a | b |\n| --- | --- |\n',
		'# ',
		'- [ ] ',
		'\\',
		' wort '
	);
	const hostile = fc
		.array(fc.oneof(fragment, fc.string()), { maxLength: 12 })
		.map((parts) => parts.join(''));

	// Never allowed, wherever they would appear.
	const forbiddenTags = new Set([
		'script',
		'style',
		'iframe',
		'object',
		'embed',
		'img',
		'picture',
		'source',
		'link',
		'meta',
		'base',
		'form',
		'button',
		'textarea',
		'select',
		'video',
		'audio'
	]);
	const loads = new Set(['src', 'srcSet', 'action', 'formAction', 'xLinkHref', 'data', 'poster']);

	it('produces nothing that runs or loads', () => {
		fc.assert(
			fc.property(hostile, (source) => {
				for (const { element, inFormula } of parse(renderMarkdown(source, 'de'))) {
					expect(forbiddenTags.has(element.tagName)).toBe(false);
					// Only KaTeX draws, and only KaTeX sets styles.
					if (!inFormula) {
						expect(['svg', 'math']).not.toContain(element.tagName);
						expect(element.properties.style).toBeUndefined();
					}
					for (const [name, value] of Object.entries(element.properties)) {
						expect(name).not.toMatch(/^on/i);
						expect(loads.has(name)).toBe(false);
						if (name !== 'href') continue;
						expect(element.tagName).toBe('a');
						expect(inFormula).toBe(false);
						expect(String(value)).toMatch(/^(https?:|mailto:|#|[^:]*$)/i);
					}
				}
			}),
			{ numRuns: 300 }
		);
	});
});
