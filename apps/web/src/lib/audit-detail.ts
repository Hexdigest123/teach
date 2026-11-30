import type { Locale } from '@teach/core';
import { formatMoment } from './format.ts';

/** One line of the detail of an entry as it is read: what it says, and its value. */
export interface DetailRow {
	label: string;
	value: string;
}

/** What `describeDetail` needs of the page: its words, its language and its time zone. */
export interface DetailWords {
	/** The label of a key the page knows, such as `role`; nothing for any other. */
	label: (key: string) => string | undefined;
	/** A value that is a word of the interface, such as a role. Nothing when it is not one. */
	word: (key: string, value: string) => string | undefined;
	yes: string;
	no: string;
	hidden: string;
	locale: Locale;
	timeZone: string;
}

/** `window_seconds` as a label when nobody has named the key: "Window seconds". */
export function humaniseKey(key: string): string {
	const text = key.replace(/[_.-]+/g, ' ').trim();
	return text === '' ? key : text.charAt(0).toUpperCase() + text.slice(1);
}

const isoMoment = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

function plain(value: unknown): string {
	if (value === null || value === undefined) return '';
	if (typeof value === 'string') return value;
	return JSON.stringify(value);
}

/** A value that came as JSON text, read as a list or as lines of its own. */
function fromJson(text: string): string {
	const trimmed = text.trim();
	if (!/^[[{]/.test(trimmed)) return text;
	try {
		const parsed: unknown = JSON.parse(trimmed);
		if (Array.isArray(parsed)) return parsed.map(plain).join(', ');
		if (parsed !== null && typeof parsed === 'object') {
			return Object.entries(parsed)
				.map(([key, child]) => `${humaniseKey(key)}: ${plain(child)}`)
				.join(', ');
		}
	} catch {
		// Cut short by the masking: it is shown as it is.
	}
	return text;
}

/**
 * The detail of an audit entry as lines a person can read: a label in words
 * for each key, times in their time zone, yes and no for a flag, and a list for
 * a list, and not the key and the JSON that are stored. The lines have been
 * through the masking already; a hidden value stays hidden. Order is kept.
 */
export function describeDetail(
	lines: readonly { key: string; value: string }[],
	words: DetailWords
): DetailRow[] {
	return lines.map(({ key, value }) => {
		const label = words.label(key) ?? humaniseKey(key);
		if (value === '[hidden]') return { label, value: words.hidden };
		if (value === 'true') return { label, value: words.yes };
		if (value === 'false') return { label, value: words.no };
		if (isoMoment.test(value)) {
			return { label, value: formatMoment(value, words.locale, words.timeZone, 'minute') };
		}
		return { label, value: words.word(key, value) ?? fromJson(value) };
	});
}
