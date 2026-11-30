export interface DeviceSummary {
	/** The browser in plain words, or null when the text does not say. */
	browser: string | null;
	/** The system in plain words, or null when the text does not say. */
	system: string | null;
}

// The first match wins, so the more specific names come before the ones they contain:
// Edge, Opera and Samsung Internet all say Chrome as well, and Chrome says Safari.
const browsers: readonly [RegExp, string][] = [
	[/\b(?:Edg|EdgA|EdgiOS|Edge)\//, 'Edge'],
	[/\b(?:OPR|OPT)\/|\bOpera\b/, 'Opera'],
	[/\bSamsungBrowser\//, 'Samsung Internet'],
	[/\bVivaldi\//, 'Vivaldi'],
	[/\b(?:Firefox|FxiOS)\//, 'Firefox'],
	// Without a word boundary, so that HeadlessChrome counts.
	[/(?:Chrome|Chromium|CriOS)\//, 'Chrome'],
	[/\bVersion\/[\d.]+.*\bSafari\//, 'Safari']
];

// Android says Linux as well, and the iPhone says it is a Mac.
const systems: readonly [RegExp, string][] = [
	[/\bWindows\b/, 'Windows'],
	[/\bAndroid\b/, 'Android'],
	[/\b(?:iPhone|iPad|iPod)\b/, 'iOS'],
	[/\bCrOS\b/, 'ChromeOS'],
	[/\b(?:Macintosh|Mac OS X)\b/, 'macOS'],
	[/\bLinux\b|\bX11\b/, 'Linux']
];

/**
 * The browser and the system that a user agent text names, in plain words and
 * without versions. The text is kept as the session holds it and is never
 * stored again; a text that names neither gives nulls.
 */
export function summariseUserAgent(userAgent: string | null | undefined): DeviceSummary {
	// A user agent is a short text; anything longer is not worth reading.
	const text = (userAgent ?? '').slice(0, 512);
	return {
		browser: browsers.find(([pattern]) => pattern.test(text))?.[1] ?? null,
		system: systems.find(([pattern]) => pattern.test(text))?.[1] ?? null
	};
}
