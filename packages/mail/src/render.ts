import type { Block, Content, Copy } from './content';
import { escapeHtml } from './format';
import { de } from './locales/de';
import { en } from './locales/en';
import type { MailLocale, MessageData, MessageKind, RenderedMessage } from './types';
import { MailError, assertHeaderValue } from './validate';

const copies: Record<MailLocale, Copy> = { de, en };

// No colours are set on the page, so a mail client in light or dark mode keeps
// its own text and background. The button and the code box carry their own
// colours and read on both.
const fontStack = "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const monoStack = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const accent = '#0d6abb';
const edge = '#7a808a';

function renderText(content: Content): string {
	const lines = [content.heading, ''];
	for (const block of content.blocks) {
		switch (block.type) {
			case 'paragraph':
				lines.push(block.text, '');
				break;
			case 'code':
				lines.push(block.value, '');
				break;
			case 'action':
				lines.push(`${block.label}:`, block.url, '');
				break;
		}
	}
	lines.push(content.footer);
	return `${lines.join('\n')}\n`;
}

function renderBlock(block: Block): string {
	switch (block.type) {
		case 'paragraph':
			return `<p style="margin:0 0 16px;">${escapeHtml(block.text)}</p>`;
		case 'code':
			return `<p style="margin:0 0 16px;padding:16px;border:2px solid ${edge};border-radius:12px;text-align:center;text-indent:0.25em;font-family:${monoStack};font-size:32px;line-height:1.2;font-weight:700;letter-spacing:0.25em;">${escapeHtml(block.value)}</p>`;
		case 'action': {
			const url = escapeHtml(block.url);
			return [
				`<p style="margin:0 0 16px;"><a href="${url}" style="display:inline-block;padding:12px 24px;border-radius:16px;background-color:${accent};color:#ffffff;font-weight:700;text-decoration:none;">${escapeHtml(block.label)}</a></p>`,
				`<p style="margin:0 0 16px;font-size:14px;">${escapeHtml(block.fallback)}<br><a href="${url}" style="word-break:break-all;">${url}</a></p>`
			].join('\n');
		}
	}
}

function renderHtml(content: Content, locale: MailLocale): string {
	return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(content.subject)}</title>
</head>
<body style="margin:0;padding:24px 16px;font-family:${fontStack};font-size:16px;line-height:1.5;">
<div style="max-width:520px;margin:0 auto;">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;font-weight:700;">${escapeHtml(content.heading)}</h1>
${content.blocks.map(renderBlock).join('\n')}
<p style="margin:24px 0 0;font-size:14px;opacity:0.8;">${escapeHtml(content.footer)}</p>
</div>
</body>
</html>
`;
}

/**
 * Renders one message in one language. Pure: the same input gives the same
 * output. Throws a MailError for a link, code, number or date that cannot be
 * used. Names are cleaned and shortened rather than refused, so that a stored
 * display name never blocks a sign-in.
 */
export function renderMessage<K extends MessageKind>(
	kind: K,
	locale: MailLocale,
	data: MessageData[K]
): RenderedMessage {
	if (!Object.hasOwn(copies, locale) || !Object.hasOwn(copies[locale], kind)) {
		throw new MailError('invalid-data', 'message kind or locale is not supported');
	}
	const content = (copies[locale][kind] as (data: MessageData[K]) => Content)(data);
	assertHeaderValue('subject', content.subject);
	return {
		subject: content.subject,
		text: renderText(content),
		html: renderHtml(content, locale)
	};
}
