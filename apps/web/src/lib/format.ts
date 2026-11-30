import type { Locale } from '@teach/core';

// English dates are written the British way: day first, 24-hour clock, and no
// narrow no-break space that differs between ICU versions.
const intlLocale: Record<Locale, string> = { de: 'de-DE', en: 'en-GB' };

/**
 * A moment as the admin's tables show it, in the time zone of the person who
 * looks, such as "30.11.2026, 14:05" or "30 Nov 2026, 14:05". The server and the
 * browser produce the same text, so a page does not change when it wakes up.
 * `second` adds the seconds, for a trail where the order of events matters.
 */
export function formatMoment(
	value: Date | string,
	locale: Locale,
	timeZone: string,
	precision: 'minute' | 'second' = 'minute'
): string {
	const date = typeof value === 'string' ? new Date(value) : value;
	if (Number.isNaN(date.getTime())) return '';
	return new Intl.DateTimeFormat(intlLocale[locale], {
		dateStyle: 'medium',
		timeStyle: precision === 'second' ? 'medium' : 'short',
		hour12: false,
		timeZone
	}).format(date);
}

/**
 * A day without the time, such as "30.11.2026" or "30 Nov 2026", in the time zone of
 * the person who looks: for what is known to the day, such as the last activity of a session.
 */
export function formatDay(value: Date | string, locale: Locale, timeZone: string): string {
	const date = typeof value === 'string' ? new Date(value) : value;
	if (Number.isNaN(date.getTime())) return '';
	return new Intl.DateTimeFormat(intlLocale[locale], { dateStyle: 'medium', timeZone }).format(
		date
	);
}
