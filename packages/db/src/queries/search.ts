/**
 * The text as a LIKE pattern that matches it anywhere, literally: the
 * wildcards `%` and `_` and the escape character itself lose their meaning.
 */
export function containsPattern(text: string): string {
	return `%${text.replace(/[\\%_]/g, '\\$&')}%`;
}

/** The text as a LIKE pattern that matches what begins with it, literally. */
export function prefixPattern(text: string): string {
	return `${text.replace(/[\\%_]/g, '\\$&')}%`;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether the text can be compared with a uuid column; anything else would fail the query. */
export function isUuid(text: string): boolean {
	return uuidPattern.test(text);
}

/** The text as a calendar date written `YYYY-MM-DD`, or undefined for anything else, such as 2026-02-31. */
export function isoDate(text: string | undefined): string | undefined {
	if (text === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined;
	const date = new Date(`${text}T00:00:00Z`);
	// A month 13 is no date, and a 31st of February would roll over into March.
	return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text
		? text
		: undefined;
}
