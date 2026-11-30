/**
 * Text that a person chose, such as a name, made safe for a terminal: control characters,
 * line breaks and the characters that reorder text become a question mark, so that an account
 * cannot move the cursor, rewrite the line above or hide the end of a line.
 */
export function printable(text: string): string {
	return text.replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, '?');
}

/** A moment in UTC, to the second: 2026-11-30T15:51:05Z. */
export function formatTime(date: Date): string {
	return `${date.toISOString().slice(0, 19)}Z`;
}

/** Rows of text as lines with aligned columns; the last column is not padded. */
export function table(header: readonly string[], rows: readonly (readonly string[])[]): string[] {
	const all = [header, ...rows].map((row) => row.map(printable));
	const widths = header.map((_, column) =>
		Math.max(...all.map((row) => (row[column] ?? '').length))
	);
	return all.map((row) =>
		row
			.map((cell, column) => (column === row.length - 1 ? cell : cell.padEnd(widths[column] ?? 0)))
			.join('  ')
			.trimEnd()
	);
}

/** A whole number from a command line, or undefined for anything else. */
export function parseCount(text: string, max = 1_000_000): number | undefined {
	if (!/^\d+$/.test(text)) return undefined;
	const value = Number(text);
	return value >= 1 && value <= max ? value : undefined;
}
