const base = 'http://redirect.invalid';

/** A backslash, a control character or whitespace. */
function hasForbiddenCharacter(value: string): boolean {
	for (const character of value) {
		const code = character.codePointAt(0) ?? 0;
		if (code <= 0x1f || code === 0x7f || character === '\\' || /\s/.test(character)) return true;
	}
	return false;
}

/**
 * The path and query of a place on this site to send a person to after they
 * sign in, or `fallback` when the value is anything else. A value that came
 * from a request is never used as a location without passing through here.
 *
 * Only a path that starts with a single slash is accepted. A second slash or a
 * backslash would make a browser read a host name, a scheme would leave the
 * site, and browsers drop whitespace and control characters inside a location,
 * so all of them are refused. The path is also normalised and checked once
 * more, because dot segments can turn `/..//host` into `//host`.
 */
export function safeRedirectTarget(value: string | null | undefined, fallback = '/'): string {
	if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//'))
		return fallback;
	if (hasForbiddenCharacter(value)) return fallback;
	const url = new URL(value, base);
	const target = url.pathname + url.search;
	if (url.origin !== base || target.startsWith('//')) return fallback;
	return target;
}
