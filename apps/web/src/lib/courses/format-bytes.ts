import type { Locale } from '@teach/core';

const intlLocale: Record<Locale, string> = { de: 'de-DE', en: 'en-GB' };
const units = ['B', 'KB', 'MB', 'GB'] as const;

/** A size in bytes as a person reads it: "812 B", "1.4 MB". Powers of 1024, one decimal at most. */
export function formatBytes(bytes: number, locale: Locale): string {
	let value = Math.max(0, bytes);
	let unit = 0;
	while (value >= 1024 && unit < units.length - 1) {
		value /= 1024;
		unit += 1;
	}
	const number = new Intl.NumberFormat(intlLocale[locale], {
		maximumFractionDigits: unit === 0 ? 0 : 1
	}).format(value);
	return `${number} ${units[unit]}`;
}
