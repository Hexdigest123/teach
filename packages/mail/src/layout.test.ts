import { describe, expect, it } from 'vitest';
import type { Content } from './content';
import { renderHtml } from './layout';
import { palette, roleClass, roles } from './palette';
import type { Role } from './palette';
import { renderMessage } from './index';
import type { MailLocale, MessageKind } from './index';
import { sampleData } from './samples';

const samples = sampleData;

const kinds = Object.keys(samples) as MessageKind[];
const locales: MailLocale[] = ['de', 'en'];

// The browser test in apps/web/e2e/mail-contrast.e2e.ts measures the result in
// Chromium. These checks read the markup, so that a mistake shows up at once.

const lightHex = new Set<string>(Object.values(palette.light));
const darkHex = new Set<string>(Object.values(palette.dark));

function parts(html: string): { head: string; styles: string; markup: string } {
	const styles = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
	return {
		head: html.slice(0, html.indexOf('<body')),
		styles,
		markup: html.slice(html.indexOf('<body'))
	};
}

function tags(markup: string, names: string[]): { tag: string; name: string; text: string }[] {
	const pattern = new RegExp(`<(${names.join('|')})\\b([^>]*)>([^<]*)`, 'g');
	return [...markup.matchAll(pattern)].map((match) => ({
		tag: match[0],
		name: match[1] ?? '',
		text: match[3] ?? ''
	}));
}

const hasText = (text: string) => text.replaceAll('&nbsp;', '').trim() !== '';

describe.each(locales.flatMap((locale) => kinds.map((kind) => [locale, kind] as const)))(
	'%s %s colours',
	(locale, kind) => {
		const { html } = renderMessage(kind, locale, samples[kind]);
		const { styles, markup } = parts(html);

		it('wraps everything in a full-width table with its own background', () => {
			const first = /<body[^>]*>\s*(<table[^>]*>)/.exec(html)?.[1] ?? '';
			expect(first).toContain('role="presentation"');
			expect(first).toContain('width="100%"');
			expect(first).toContain(`bgcolor="${palette.light.page}"`);
			expect(first).toContain(`background-color:${palette.light.page}`);
			expect(html).toMatch(/<\/table>\n<\/body>\n<\/html>\n$/);
		});

		it('gives the body a background and a foreground of its own', () => {
			const body = /<body([^>]*)>/.exec(html)?.[1] ?? '';
			expect(body).toContain(`bgcolor="${palette.light.page}"`);
			expect(body).toContain(`background-color:${palette.light.page}`);
			expect(body).toContain(`;color:${palette.light.ink}`);
		});

		it('sets a foreground inline on every paragraph, heading and link', () => {
			const found = tags(markup, ['p', 'h1', 'a']);
			expect(found.length).toBeGreaterThan(3);
			for (const { tag } of found) expect(tag).toMatch(/style="[^"]*(^|;)color:#[0-9a-f]{6}/);
		});

		it('sets a foreground inline on every cell that holds text', () => {
			const withText = tags(markup, ['td']).filter(({ text }) => hasText(text));
			expect(withText.length).toBeGreaterThan(0);
			for (const { tag } of withText) expect(tag).toMatch(/style="[^"]*(^|;)color:#[0-9a-f]{6}/);
		});

		it('sets a background next to every bgcolor attribute, and the same colour', () => {
			const withBackground = [...markup.matchAll(/<[^>]*\bbgcolor="(#[0-9a-f]{6})"[^>]*>/g)];
			expect(withBackground.length).toBeGreaterThan(3);
			for (const match of withBackground) {
				expect(match[0]).toContain(`background-color:${match[1]}`);
			}
		});

		it('uses only palette colours: light ones inline, dark ones in the style block', () => {
			const inline = markup.match(/#[0-9a-f]{3,8}\b/gi) ?? [];
			expect(inline.length).toBeGreaterThan(10);
			for (const value of inline) expect(lightHex.has(value)).toBe(true);
			const dark = styles.match(/#[0-9a-f]{3,8}\b/gi) ?? [];
			expect(dark.length).toBeGreaterThan(10);
			for (const value of dark) expect(darkHex.has(value)).toBe(true);
		});

		it('names no colour and sets no opacity, so that nothing is left to the client', () => {
			expect(markup).not.toMatch(
				/(^|[;"\s])(color|background|background-color|border-color):\s*(inherit|transparent|currentcolor|initial|unset)/i
			);
			expect(markup).not.toMatch(/opacity|rgba?\(|hsla?\(|var\(/i);
			expect(markup).not.toMatch(/[:\s](white|black|gray|grey|red|blue)\b[;"]/i);
		});

		it('swaps every class it uses in the dark scheme, inside a media query', () => {
			const used = new Set([...markup.matchAll(/class="(m-[a-z]+)"/g)].map((match) => match[1]));
			expect(used.size).toBeGreaterThan(5);
			const media = /@media \(prefers-color-scheme:dark\)\{([\s\S]*?)\n\}/.exec(styles)?.[1] ?? '';
			for (const name of used) {
				expect(media).toContain(`.${name}{`);
				expect(Object.keys(roles).map((role) => roleClass(role as Role))).toContain(name);
			}
			expect(media.match(/;?[a-z-]+:#[0-9a-f]{6}(?! !important)[;}\n]/g) ?? []).toEqual([]);
		});

		it('also covers the dark mode of Outlook.com', () => {
			expect(styles).toMatch(/\[data-ogsc\] \.m-text\{color:#e7e7f0 !important\}/);
			expect(styles).toMatch(/\[data-ogsb\] \.m-page\{background-color:#16152c !important\}/);
		});

		it('says it supports both schemes, in the head and in the style block', () => {
			expect(html).toContain('<meta name="color-scheme" content="light dark">');
			expect(html).toContain('<meta name="supported-color-schemes" content="light dark">');
			expect(styles).toContain(':root{color-scheme:light dark;supported-color-schemes:light dark}');
		});

		it('keeps the light version complete when the style block is dropped', () => {
			const stripped = html.replace(/<style>[\s\S]*?<\/style>/, '');
			expect(stripped).not.toContain('<style');
			expect(stripped).not.toContain('@media');
			const pairs = [...stripped.matchAll(/<(p|h1|a)\b[^>]*style="([^"]*)"/g)];
			for (const [, , style] of pairs) expect(style).toMatch(/(^|;)color:#[0-9a-f]{6}/);
		});

		it('has the mark and the name of the product in the header, built from cells', () => {
			expect(markup).toContain('class="m-wordmark"');
			expect(markup.match(/class="m-bar"/g)).toHaveLength(3);
			expect(markup).toContain(`bgcolor="${palette.light.accent}"`);
			expect(markup).not.toMatch(/<(img|svg|picture|canvas)\b/i);
			expect(markup).not.toMatch(/background-image|font-face/i);
		});
	}
);

describe('the button', () => {
	const { html } = renderMessage('invitation', 'en', samples.invitation);

	it('is a cell with its own background and edge, holding a link with its own label colour', () => {
		const cell =
			/<td class="m-fill" bgcolor="(#[0-9a-f]{6})" style="([^"]*)"[^>]*><a class="m-label"([^>]*)>/.exec(
				html
			);
		expect(cell, 'a button cell with a label').not.toBeNull();
		expect(cell?.[1]).toBe(palette.light.accent);
		expect(cell?.[2]).toContain(`background-color:${palette.light.accent}`);
		expect(cell?.[2]).toContain(`border-color:${palette.light.accentDeep}`);
		expect(cell?.[2]).toContain('border-style:solid');
		expect(cell?.[3]).toContain(`color:${palette.light.accentInk}`);
		expect(cell?.[3]).toContain('display:inline-block');
	});

	it('has a plain link under it that is written out in full', () => {
		expect(html).toContain(`>${samples.invitation.link.replaceAll('&', '&amp;')}</a></p>`);
		expect(html).toMatch(/class="m-link"[^>]*text-decoration:underline/);
	});
});

describe('the code box', () => {
	const { html } = renderMessage('sign-in-code', 'en', samples['sign-in-code']);

	it('has its own background, edge and foreground', () => {
		const cell = /<td class="m-code" bgcolor="(#[0-9a-f]{6})" style="([^"]*)"/.exec(html);
		expect(cell?.[1]).toBe(palette.light.sunken);
		expect(cell?.[2]).toContain(`background-color:${palette.light.sunken}`);
		expect(cell?.[2]).toContain(`color:${palette.light.ink}`);
		expect(cell?.[2]).toContain(`border-color:${palette.light.lineStrong}`);
	});
});

describe('the layout takes a message in a few lines', () => {
	const content: Content = {
		subject: 'Subject',
		heading: 'Heading',
		blocks: [
			{ type: 'paragraph', text: 'A paragraph.' },
			{ type: 'code', value: 'ABCD1234' },
			{ type: 'action', label: 'Go', url: 'https://teach.example.org/go', fallback: 'Or copy:' }
		],
		footer: 'Footer'
	};

	it('renders a heading, paragraphs, a code box, a button and a footer', () => {
		const html = renderHtml(content, 'en');
		for (const part of ['Heading', 'A paragraph.', 'ABCD1234', '>Go</a>', 'Or copy:', 'Footer']) {
			expect(html).toContain(part);
		}
	});

	it('renders a message with nothing but a heading and a footer', () => {
		const html = renderHtml({ subject: 'S', heading: 'H', blocks: [], footer: 'F' }, 'de');
		expect(html).toContain('<html lang="de">');
		expect(html).toContain('>H</h1>');
		expect(html).toContain('>F</p>');
	});

	it('escapes what it is given', () => {
		const html = renderHtml(
			{ ...content, heading: '<b>x</b>', blocks: [{ type: 'paragraph', text: '"&"' }] },
			'en'
		);
		expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
		expect(html).toContain('&quot;&amp;&quot;');
		expect(html).not.toContain('<b>x');
	});
});
