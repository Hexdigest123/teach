import type { SafeHtml } from '#lib/safe-html.ts';

/** One event of the tutor stream. The server writes them as lines of JSON. */
export type TutorStreamEvent =
	| { t: 'text'; d: string }
	| { t: 'html'; d: SafeHtml }
	| { t: 'end' }
	| { t: 'stopped' }
	| { t: 'error'; reason: string };

/** What the person is told: why no text came. */
export type TutorFailure = 'budget' | 'unavailable' | 'failed' | 'refused';

export function parseTutorLine(line: string): TutorStreamEvent | null {
	try {
		const event = JSON.parse(line) as { t?: unknown; d?: unknown; reason?: unknown };
		if ((event.t === 'text' || event.t === 'html') && typeof event.d === 'string') {
			return { t: event.t, d: event.d } as TutorStreamEvent;
		}
		if (event.t === 'end' || event.t === 'stopped') return { t: event.t };
		if (event.t === 'error') {
			return { t: 'error', reason: typeof event.reason === 'string' ? event.reason : 'failed' };
		}
	} catch {
		// A line that is not JSON is not an event.
	}
	return null;
}

/** The status of a refused request as the failure the interface has words for. */
export function failureOfStatus(status: number): TutorFailure {
	if (status === 429) return 'budget';
	if (status === 403 || status === 409) return 'refused';
	if (status === 503) return 'unavailable';
	return 'failed';
}

/**
 * Reads the stream of the tutor and calls `onevent` for each event as it arrives, also when a
 * line is split across two chunks. Resolves when the stream has ended.
 */
export async function readTutorStream(
	body: ReadableStream<Uint8Array>,
	onevent: (event: TutorStreamEvent) => void
): Promise<void> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let pending = '';
	try {
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			pending += decoder.decode(value, { stream: true });
			let newline = pending.indexOf('\n');
			while (newline >= 0) {
				const event = parseTutorLine(pending.slice(0, newline));
				if (event) onevent(event);
				pending = pending.slice(newline + 1);
				newline = pending.indexOf('\n');
			}
		}
		const last = parseTutorLine(pending + decoder.decode());
		if (last) onevent(last);
	} finally {
		reader.releaseLock();
	}
}
