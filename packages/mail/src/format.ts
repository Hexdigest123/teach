import type { MailLocale } from './types';
import { MailError, hasControlCharacter } from './validate';

const entities: Record<string, string> = {
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;'
};

/** Escapes text for element content and for double- or single-quoted attribute values. */
export function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (character) => entities[character] ?? character);
}

const maxNameLength = 60;

/**
 * Prepares a name that a person chose for themselves (an inviter, a device) for
 * use in a subject and in running text. Line breaks, control characters and
 * characters that reorder text become single spaces, and a long name is cut.
 * Returns null when nothing is left.
 */
export function cleanName(value: string | null): string | null {
	if (value === null) return null;
	const flat = value
		.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]+/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	if (flat === '') return null;
	const characters = Array.from(flat);
	if (characters.length <= maxNameLength) return flat;
	return `${characters
		.slice(0, maxNameLength - 1)
		.join('')
		.trimEnd()}…`;
}

/** Returns the address in normalised form. Only http and https links without credentials pass. */
export function safeLink(name: string, value: string): string {
	const refuse = () => new MailError('invalid-data', `${name} is not a valid link`);
	if (typeof value !== 'string' || hasControlCharacter(value) || !URL.canParse(value)) {
		throw refuse();
	}
	const url = new URL(value);
	if (url.protocol !== 'http:' && url.protocol !== 'https:') throw refuse();
	if (url.username !== '' || url.password !== '') throw refuse();
	return url.href;
}

/**
 * An email address that is written into a sentence, such as the old and the new address of an
 * account. Anything that is not one plain address is refused rather than cleaned: no white space,
 * angle brackets or quotes, no control characters and no characters that reorder text. Whatever
 * the address holds is escaped for the HTML part like every other value.
 */
export function safeAddress(name: string, value: string): string {
	if (
		typeof value !== 'string' ||
		value.length > 254 ||
		!/^[^\s@<>"]+@[^\s@<>"]+$/.test(value) ||
		/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value)
	) {
		throw new MailError('invalid-data', `${name} is not a valid email address`);
	}
	return value;
}

export function safeCode(value: string): string {
	if (typeof value !== 'string' || !/^[A-Za-z0-9]{4,12}$/.test(value)) {
		throw new MailError('invalid-data', 'code is not a valid sign-in code');
	}
	return value;
}

export function positiveInteger(name: string, value: number): number {
	if (!Number.isInteger(value) || value < 1) {
		throw new MailError('invalid-data', `${name} is not a positive whole number`);
	}
	return value;
}

export function count(name: string, value: number): number {
	if (!Number.isInteger(value) || value < 0 || value > 1_000_000) {
		throw new MailError('invalid-data', `${name} is not a count`);
	}
	return value;
}

/** An unknown zone falls back to UTC, which the message then names. */
function resolveTimeZone(value: string | undefined): string {
	if (value === undefined || value === '') return 'UTC';
	try {
		return new Intl.DateTimeFormat('en', { timeZone: value }).resolvedOptions().timeZone;
	} catch {
		return 'UTC';
	}
}

const joiners: Record<MailLocale, (date: string, time: string, zone: string) => string> = {
	de: (date, time, zone) => `${date} um ${time} Uhr (${zone})`,
	en: (date, time, zone) => `${date} at ${time} (${zone})`
};

/**
 * Formats a moment for the locale in an IANA time zone, default UTC, and names
 * the zone, as in "7. Dezember 2026 um 14:05 Uhr (Europe/Berlin)".
 */
export function formatInstant(
	name: string,
	value: Date,
	locale: MailLocale,
	timeZone: string | undefined
): string {
	if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
		throw new MailError('invalid-data', `${name} is not a valid date`);
	}
	const zone = resolveTimeZone(timeZone);
	const date = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: zone }).format(value);
	const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone: zone }).format(
		value
	);
	// Newer ICU versions put a narrow no-break space before "PM".
	const plain = (text: string) => text.replace(/[\p{Zs}]/gu, ' ');
	return joiners[locale](plain(date), plain(time), zone);
}
