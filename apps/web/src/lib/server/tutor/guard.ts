import { normalised, statesResult } from './context.ts';

/**
 * Whether a tutor text states a secret: the final answer of the task, or an intermediate result
 * of the reference solution that the rung reached does not give (`tutorContext`). Short secrets such as a
 * single digit are compared as whole tokens, and only when the task does not contain them
 * itself: "3" in "3 + 4" is not a leak. Intermediate results of one character (`results`) count
 * only where the text states them as a result ("= 7", "is 7", "gives 7") and the task does not.
 */
export function leaks(
	text: string,
	secrets: readonly string[],
	taskMd: string,
	results: readonly string[] = []
): boolean {
	if (results.some((value) => statesResult(text, value) && !statesResult(taskMd, value))) {
		return true;
	}
	if (secrets.length === 0) return false;
	const haystack = normalised(text);
	return secrets.some((secret) => {
		const needle = normalised(secret);
		if (needle === '') return false;
		if (needle.length > 2) return haystack.includes(needle);
		// A short secret counts as a whole token of the text with its spaces, not inside a word or number.
		const spaced = (value: string) => value.toLowerCase().replace(/[$\\{}]/g, ' ');
		const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const token = new RegExp(`(?<![0-9a-z]|[0-9][.,])${escaped}(?![0-9a-z]|[.,][0-9])`);
		return token.test(spaced(text)) && !token.test(spaced(taskMd));
	});
}

export interface GuardedStream {
	text: AsyncGenerator<string>;
	/** True when the stream was cut because the text was about to state a secret. */
	state: { stopped: boolean };
}

/**
 * Passes a stream on with a delay: text is released only when it is older than `holdBack`
 * characters, so that a secret that completes in a later chunk is caught before it was sent. At
 * the end the rest is checked and released. A text that leaks ends the stream, and the held back
 * part is never sent.
 */
export function guardStream(
	source: AsyncIterable<string>,
	isLeak: (text: string) => boolean,
	holdBack: number
): GuardedStream {
	const state = { stopped: false };
	async function* run(): AsyncGenerator<string> {
		let full = '';
		let sent = 0;
		for await (const chunk of source) {
			full += chunk;
			if (isLeak(full)) {
				state.stopped = true;
				return;
			}
			const safe = full.length - holdBack;
			if (safe > sent) {
				yield full.slice(sent, safe);
				sent = safe;
			}
		}
		if (isLeak(full)) {
			state.stopped = true;
			return;
		}
		if (full.length > sent) yield full.slice(sent);
	}
	return { text: run(), state };
}

/** How far to hold text back for these secrets. */
export const holdBackFor = (secrets: readonly string[]): number =>
	Math.max(96, ...secrets.map((secret) => secret.length * 3));
