/**
 * How long to wait, as words in the given language: "40 seconds", "15 minutes"
 * or "1 hour". The time is rounded up, so that coming back after it has passed works.
 */
export function formatWait(seconds: number, locale: string): string {
	const [value, unit] =
		seconds < 60
			? [Math.max(1, Math.ceil(seconds)), 'second']
			: seconds < 3600
				? [Math.ceil(seconds / 60), 'minute']
				: [Math.ceil(seconds / 3600), 'hour'];
	return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(value);
}
