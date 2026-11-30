export type LogFields = Record<string, string | number | boolean | null | undefined>;

export interface Logger {
	info(event: string, fields?: LogFields): void;
	error(event: string, fields?: LogFields): void;
}

/**
 * One JSON line per event, on standard output. The fields name the job and the attempt; they
 * never hold an input, an answer, a prompt or a key.
 */
export const jsonLogger: Logger = {
	info: (event, fields) => console.log(JSON.stringify({ level: 'info', event, ...fields })),
	error: (event, fields) => console.error(JSON.stringify({ level: 'error', event, ...fields }))
};

export const silentLogger: Logger = { info: () => {}, error: () => {} };
