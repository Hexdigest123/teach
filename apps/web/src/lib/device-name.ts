/**
 * A name for a passkey that says where it lives, taken from the user agent of
 * the browser, such as "Firefox (Linux)". Undefined when the user agent says
 * neither. Only to suggest a name: a person can call the passkey what they like.
 */
export function deviceName(userAgent: string): string | undefined {
	// Order matters: most browsers also say Chrome, and Chrome also says Safari.
	const browser = /Edg(?:e|A|iOS)?\//.test(userAgent)
		? 'Edge'
		: /OPR\/|Opera/.test(userAgent)
			? 'Opera'
			: /Firefox\/|FxiOS\//.test(userAgent)
				? 'Firefox'
				: /Chrome\/|CriOS\//.test(userAgent)
					? 'Chrome'
					: /Safari\//.test(userAgent)
						? 'Safari'
						: undefined;
	// Android says Linux as well, and an iPad may say Macintosh, so the specific ones come first.
	const system = /Android/.test(userAgent)
		? 'Android'
		: /iPhone|iPad|iPod/.test(userAgent)
			? 'iOS'
			: /CrOS/.test(userAgent)
				? 'ChromeOS'
				: /Windows/.test(userAgent)
					? 'Windows'
					: /Macintosh|Mac OS X/.test(userAgent)
						? 'macOS'
						: /Linux|X11/.test(userAgent)
							? 'Linux'
							: undefined;
	if (browser !== undefined && system !== undefined) return `${browser} (${system})`;
	return browser ?? system;
}
