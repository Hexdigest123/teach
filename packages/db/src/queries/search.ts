/**
 * The text as a LIKE pattern that matches it anywhere, literally: the
 * wildcards `%` and `_` and the escape character itself lose their meaning.
 */
export function containsPattern(text: string): string {
	return `%${text.replace(/[\\%_]/g, '\\$&')}%`;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether the text can be compared with a uuid column; anything else would fail the query. */
export function isUuid(text: string): boolean {
	return uuidPattern.test(text);
}
