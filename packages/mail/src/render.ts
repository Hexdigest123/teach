import type { Content, Copy } from './content';
import { renderHtml } from './layout';
import { de } from './locales/de';
import { en } from './locales/en';
import type { MailLocale, MessageData, MessageKind, RenderedMessage } from './types';
import { MailError, assertHeaderValue } from './validate';

const copies: Record<MailLocale, Copy> = { de, en };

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
