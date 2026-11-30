/** What a command could not do, in words for the operator. The command line ends with status 1. */
export class Failure extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'Failure';
	}
}

/** A command line that is not valid: a word, an option or a value that does not belong. Status 2. */
export class UsageError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'UsageError';
	}
}

function firstLine(text: string): string {
	return text.split('\n')[0] ?? text;
}

/**
 * What can be said about an error, in one line: its code, such as ECONNREFUSED, or its name, and
 * the first line of its message. Never a stack. Whoever prints it passes it through `printable`.
 */
export function describeError(error: unknown): string {
	if (!(error instanceof Error)) return 'unknown error';
	const code = (error as { code?: unknown }).code;
	const name = typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? code : error.name;
	const message = firstLine(error.message).slice(0, 160);
	return message === '' ? name : `${name}: ${message}`;
}
