import type { Block, Content } from './content';
import { productName } from './content';
import { escapeHtml } from './format';
import { roleBackground, roleClass, roleDeclarations, roles } from './palette';
import type { Role } from './palette';
import type { MailLocale } from './types';

// Every part of a message that has a colour sets it inline, and sets its
// background and its foreground together, so that no client can pair one of
// ours with one of its own: a page that paints its own background, a viewer
// that injects the mail into a dark page, a client that drops the style block.
// The style block only swaps the pairs for the dark scheme.

const fontStack = "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const monoStack = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

const body = `font-family:${fontStack};font-size:16px;line-height:1.5;font-weight:400`;
const small = `font-family:${fontStack};font-size:14px;line-height:1.5;font-weight:400`;

/** The class, the bgcolor attribute and the style of an element with a role. The role's colours come last so that they win. */
function paint(role: Role, style = ''): string {
	const background = roleBackground(role);
	const bgcolor = background === undefined ? '' : ` bgcolor="${background}"`;
	const declarations = [style, roleDeclarations(role, 'light')].filter((part) => part !== '');
	return `class="${roleClass(role)}"${bgcolor} style="${declarations.join(';')};"`;
}

interface TableOptions {
	role?: Role;
	width?: string;
	align?: string;
}

/** A table that only lays out: no spacing of its own, so that each part sets its own. */
function table(style: string, rows: string, { role, width, align }: TableOptions = {}): string {
	const attributes = [
		'role="presentation"',
		'cellpadding="0"',
		'cellspacing="0"',
		'border="0"',
		width === undefined ? '' : `width="${width}"`,
		align === undefined ? '' : `align="${align}"`,
		role === undefined ? `style="${style};"` : paint(role, style)
	].filter((part) => part !== '');
	return `<table ${attributes.join(' ')}>\n${rows}\n</table>`;
}

const row = (cells: string) => `<tr>${cells}</tr>`;

/** The dark scheme as rules on the same classes. The Outlook.com selectors repeat them for its own dark mode. */
function darkStyles(): string {
	const rules = (Object.keys(roles) as Role[]).map((role) => ({
		selector: `.${roleClass(role)}`,
		declarations: roleDeclarations(role, 'dark', true).split(';')
	}));
	const scheme = rules.map((rule) => `${rule.selector}{${rule.declarations.join(';')}}`);
	const outlook = rules.flatMap((rule) =>
		rule.declarations.map((declaration) => {
			const attribute = declaration.startsWith('color:') ? 'data-ogsc' : 'data-ogsb';
			return `[${attribute}] ${rule.selector}{${declaration}}`;
		})
	);
	return [
		':root{color-scheme:light dark;supported-color-schemes:light dark}',
		`@media (prefers-color-scheme:dark){\n${scheme.join('\n')}\n}`,
		...outlook
	].join('\n');
}

/** The mark of the logo as table cells: three bars that grow, on the accent tile with its lower edge. */
function renderMark(): string {
	const collapsed = 'border-collapse:collapse';
	const bar = (height: number) =>
		`<td valign="bottom" style="padding:0;">${table(
			collapsed,
			row(
				`<td ${paint('bar', `width:4px;height:${height}px;font-size:0;line-height:0;border-radius:2px`)} width="4" height="${height}">&nbsp;</td>`
			)
		)}</td>`;
	const gap = '<td width="2" style="width:2px;padding:0;font-size:0;line-height:0;">&nbsp;</td>';
	const bars = table(collapsed, row(`${bar(7)}${gap}${bar(11)}${gap}${bar(15)}`));
	const tile = `<td ${paint('fill', 'width:28px;height:24px;border-style:solid;border-width:2px 2px 4px 2px;border-radius:10px')} width="28" height="24" align="center" valign="bottom">${table(
		collapsed,
		row(`<td style="padding:0 0 5px 0;">${bars}</td>`)
	)}</td>`;
	return table('border-collapse:separate', row(tile));
}

function renderHeader(): string {
	const mark = `<td valign="middle" style="padding:0 10px 0 0;">${renderMark()}</td>`;
	const wordmark = `<td valign="middle" ${paint('wordmark', `padding:0;font-family:${fontStack};font-size:24px;line-height:1;font-weight:900;letter-spacing:-0.02em`)}>${escapeHtml(productName)}</td>`;
	return table('border-collapse:collapse', row(`${mark}${wordmark}`));
}

/** The parts of a block, each of which sits in a row of its own. */
function renderBlock(block: Block): string[] {
	switch (block.type) {
		case 'paragraph':
			return [`<p ${paint('text', `margin:0;${body}`)}>${escapeHtml(block.text)}</p>`];
		case 'code': {
			const style = `padding:16px;border-style:solid;border-width:2px;border-radius:12px;text-align:center;text-indent:0.25em;font-family:${monoStack};font-size:32px;line-height:1.2;font-weight:700;letter-spacing:0.25em`;
			const cell = `<td ${paint('code', style)} align="center">${escapeHtml(block.value)}</td>`;
			return [table('border-collapse:separate;width:100%', row(cell), { width: '100%' })];
		}
		case 'action': {
			const url = escapeHtml(block.url);
			const label = `<a ${paint('label', `display:inline-block;padding:12px 24px;font-family:${fontStack};font-size:16px;line-height:1.25;font-weight:700;text-decoration:none`)} href="${url}">${escapeHtml(block.label)}</a>`;
			const cell = `<td ${paint('fill', 'border-style:solid;border-width:2px 2px 4px 2px;border-radius:16px;text-align:center')} align="center">${label}</td>`;
			const link = `<a ${paint('link', 'text-decoration:underline;word-wrap:break-word;word-break:break-all')} href="${url}">${url}</a>`;
			return [
				table('border-collapse:separate', row(cell)),
				`<p ${paint('muted', `margin:0;${small}`)}>${escapeHtml(block.fallback)}<br>${link}</p>`
			];
		}
	}
}

/**
 * The HTML part of a message. Every message goes through this one function, so
 * a new kind only supplies its content: a heading, paragraphs, optionally a
 * button and a code box, and a footer.
 */
export function renderHtml(content: Content, locale: MailLocale): string {
	// One row per part of the card, with the space below it that separates it from the next.
	const parts = [
		`<h1 ${paint('heading', `margin:0;font-family:${fontStack};font-size:22px;line-height:1.3;font-weight:700`)}>${escapeHtml(content.heading)}</h1>`,
		...content.blocks.flatMap(renderBlock)
	];
	const rows = parts.map((part, index) => {
		const below = index === parts.length - 1 ? 0 : 16;
		return row(`<td style="padding:0 0 ${below}px 0;">${part}</td>`);
	});
	const inside = table('border-collapse:collapse;width:100%', rows.join('\n'), { width: '100%' });
	const card = `<td ${paint('card', 'padding:24px;border-style:solid;border-width:1px;border-radius:16px')}>${inside}</td>`;
	const footer = `<p ${paint('muted', `margin:0;${small}`)}>${escapeHtml(content.footer)}</p>`;
	// Separate borders, or the rounded corners of the card do not reach its border.
	const column = table(
		'border-collapse:separate;border-spacing:0;width:100%;max-width:520px',
		[
			row(`<td style="padding:0 0 16px 0;">${renderHeader()}</td>`),
			row(card),
			row(`<td style="padding:16px 0 0 0;">${footer}</td>`)
		].join('\n'),
		{ width: '100%' }
	);
	const page = table(
		'border-collapse:collapse;width:100%',
		row(`<td align="center" style="padding:24px 16px;">${column}</td>`),
		{ role: 'page', width: '100%' }
	);
	return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<title>${escapeHtml(content.subject)}</title>
<style>
${darkStyles()}
</style>
</head>
<body ${paint('body', `margin:0;padding:0;${body}`)}>
${page}
</body>
</html>
`;
}
