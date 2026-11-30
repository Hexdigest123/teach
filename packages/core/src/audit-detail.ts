/** What stands where a value must not be shown. */
export const hidden = '[hidden]';

/**
 * Keys that name a secret: a token, a code, a hash, a password and the like.
 * Matching is loose on purpose, because hiding too much costs nothing here.
 */
const secretKey =
	/token|secret|code|hash|password|passphrase|otp|credential|api[-_]?key|private[-_]?key|signature/i;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A long run of letters, digits and the characters of base64 and hex looks
 * like a token or a hash, whatever its key is called. An identifier does not
 * count, nor does anything with a space, a colon or an at sign in it, which
 * rules out dates, addresses, links and sentences.
 */
function looksLikeSecret(value: string): boolean {
	return value.length >= 32 && !uuid.test(value) && /^[A-Za-z0-9+/_=-]+$/.test(value);
}

const maxTextLength = 300;
const maxDepth = 4;
const maxItems = 20;

/**
 * The detail of an audit entry made safe to show: values under a key that
 * names a secret, and values that look like one, are replaced, text is cut
 * short and nesting is cut off. Whatever is returned is plain data of strings,
 * numbers, booleans, null, arrays and objects.
 */
export function maskDetail(value: unknown, depth = 0): unknown {
	if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
	if (typeof value === 'string') {
		if (looksLikeSecret(value)) return hidden;
		return value.length > maxTextLength ? `${value.slice(0, maxTextLength)}…` : value;
	}
	if (depth >= maxDepth) return '…';
	if (Array.isArray(value)) {
		return (value as unknown[]).slice(0, maxItems).map((item) => maskDetail(item, depth + 1));
	}
	if (typeof value === 'object') {
		const masked: Record<string, unknown> = {};
		for (const [key, child] of Object.entries(value).slice(0, maxItems)) {
			masked[key] = secretKey.test(key) ? hidden : maskDetail(child, depth + 1);
		}
		return masked;
	}
	// A bigint, a symbol or a function is nothing JSON can hold.
	return '…';
}

export interface DetailLine {
	key: string;
	value: string;
}

/**
 * The lines of an entry's detail for the table: one for each top-level key
 * but the version of the shape, with the value as text. Nested values are
 * written as JSON. Everything went through `maskDetail` first.
 */
export function detailLines(detail: Record<string, unknown>): DetailLine[] {
	const masked = maskDetail(detail) as Record<string, unknown>;
	return Object.entries(masked)
		.filter(([key]) => key !== 'schema_version')
		.map(([key, value]) => ({
			key: key.length > 60 ? `${key.slice(0, 60)}…` : key,
			value: typeof value === 'string' ? value : JSON.stringify(value)
		}));
}
