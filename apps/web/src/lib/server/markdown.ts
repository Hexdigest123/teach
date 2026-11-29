import type { Element, ElementContent, Root } from 'hast';
import { fromHtml } from 'hast-util-from-html';
import katex from 'katex';
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize';
import rehypeStringify from 'rehype-stringify';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import { unified } from 'unified';
import { SKIP, visit } from 'unist-util-visit';
import type { SafeHtml } from '#lib/safe-html.ts';

/** Languages the renderer has its own words for. Content itself is never translated. */
export type ContentLanguage = 'de' | 'en';

const footnoteWords: Record<ContentLanguage, { title: string; back: string }> = {
	de: { title: 'Fußnoten', back: 'Zurück zum Verweis' },
	en: { title: 'Footnotes', back: 'Back to reference' }
};

// No images. A remote image tells its host who is reading, and it is the usual
// way for injected text to carry data out of a page. Figures from course
// material arrive together with the authenticated file route.
const withoutImages = new Set(['img', 'picture', 'source']);

const schema: SanitizeSchema = {
	...defaultSchema,
	tagNames: (defaultSchema.tagNames ?? []).filter((tag) => !withoutImages.has(tag)),
	protocols: { ...defaultSchema.protocols, href: ['http', 'https', 'mailto'] }
};

// The sanitiser puts this in front of every id, so that content cannot shadow
// an id of the page. Links inside the content have to follow.
const idPrefix = schema.clobberPrefix ?? '';

// Content sits below the heading of its page and of its section.
const headingOffset = 2;

function textOf(node: Element): string {
	return node.children.map((child) => (child.type === 'text' ? child.value : '')).join('');
}

/** remark-math and a fence with the language "math" both end up as code.language-math. */
function isFormulaSource(node: ElementContent | undefined): node is Element {
	return (
		node?.type === 'element' &&
		node.tagName === 'code' &&
		Array.isArray(node.properties.className) &&
		node.properties.className.includes('language-math')
	);
}

function renderFormula(source: string, displayMode: boolean): ElementContent[] {
	try {
		const html = katex.renderToString(source, {
			displayMode,
			// MathML next to the visual output is what assistive technology reads.
			output: 'htmlAndMathml',
			// A formula that does not parse is shown as its source, marked as an error.
			throwOnError: false,
			errorColor: 'var(--incorrect)',
			// Content must not be able to write to the server log.
			strict: 'ignore',
			// No \href, \includegraphics or \htmlClass from content.
			trust: false,
			maxExpand: 1000,
			maxSize: 40
		});
		return fromHtml(html, { fragment: true }).children as ElementContent[];
	} catch {
		// Whatever else goes wrong inside KaTeX must not take the page down.
		return [
			{
				type: 'element',
				tagName: 'code',
				properties: {},
				children: [{ type: 'text', value: source }]
			}
		];
	}
}

/**
 * Runs after sanitising, so its own output is not stripped again. Renders
 * formulas, repairs links and moves headings below those of the page.
 */
function rehypeFinish() {
	return (tree: Root) => {
		visit(tree, 'element', (node, index, parent) => {
			if (node.tagName === 'a') {
				const href = node.properties.href;
				if (typeof href !== 'string') return;
				if (href.startsWith('#')) {
					node.properties.href = `#${idPrefix}${href.slice(1)}`;
				} else if (/^https?:/i.test(href)) {
					node.properties.rel = ['noopener', 'noreferrer', 'nofollow'];
				}
				return;
			}

			const level = /^h([1-6])$/.exec(node.tagName)?.[1];
			if (level !== undefined) {
				node.tagName = `h${Math.min(Number(level) + headingOffset, 6)}`;
				return;
			}

			if (parent === undefined || index === undefined) return;
			const block = node.tagName === 'pre' ? node.children.find(isFormulaSource) : undefined;
			const source = block ?? (isFormulaSource(node) ? node : undefined);
			if (source === undefined) return;

			const rendered = renderFormula(textOf(source), block !== undefined);
			parent.children.splice(index, 1, ...rendered);
			return [SKIP, index + rendered.length];
		});
	};
}

function createProcessor(language: ContentLanguage) {
	const words = footnoteWords[language];
	return (
		unified()
			.use(remarkParse)
			.use(remarkGfm)
			.use(remarkMath)
			// HTML written into the Markdown source is dropped here.
			.use(remarkRehype, {
				// The sanitiser prefixes ids; doing it here as well would break footnotes.
				clobberPrefix: '',
				footnoteLabel: words.title,
				footnoteBackLabel: (reference, rereference) =>
					`${words.back} ${reference + 1}${rereference > 1 ? `-${rereference}` : ''}`
			})
			.use(rehypeSanitize, schema)
			.use(rehypeFinish)
			.use(rehypeStringify)
			.freeze()
	);
}

const processors: Record<ContentLanguage, ReturnType<typeof createProcessor>> = {
	de: createProcessor('de'),
	en: createProcessor('en')
};

/**
 * Renders Markdown with formulas ($inline$ and $$display$$) to HTML. The source
 * is treated as data: it can produce text, structure, links and formulas, and
 * nothing that runs or loads. `language` is the language of the content, which
 * need not be the language of the interface.
 */
export function renderMarkdown(source: string, language: ContentLanguage): SafeHtml {
	return String(processors[language].processSync(source)) as SafeHtml;
}
