import type { Locale } from '@teach/core';

// English dates are written the British way: day first, 24-hour clock, and no
// narrow no-break space that differs between ICU versions.
const intlLocale: Record<Locale, string> = { de: 'de-DE', en: 'en-GB' };

/**
 * A moment as the admin's tables show it, in the time zone of the person who
 * looks, such as "30.11.2026, 14:05" or "30 Nov 2026, 14:05". The server and the
 * browser produce the same text, so a page does not change when it wakes up.
 */
export function formatMoment(value: Date | string, locale: Locale, timeZone: string): string {
	const date = typeof value === 'string' ? new Date(value) : value;
	if (Number.isNaN(date.getTime())) return '';
	return new Intl.DateTimeFormat(intlLocale[locale], {
		dateStyle: 'medium',
		timeStyle: 'short',
		hour12: false,
		timeZone
	}).format(date);
}
