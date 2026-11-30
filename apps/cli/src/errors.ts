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
