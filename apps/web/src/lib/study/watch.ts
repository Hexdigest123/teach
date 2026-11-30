import type { AttemptState } from './types.ts';

export interface WatchOptions {
	courseId: string;
	attemptId: string;
	onstate: (state: AttemptState) => void;
	fetch?: typeof fetch;
	/** Browsers have EventSource; a test passes its own. */
	eventSource?: (url: string) => Pick<EventSource, 'addEventListener' | 'close'>;
	/** How often the attempt is asked for when no event has come. */
	pollMs?: number;
}

/**
 * Waits for a queued check. The event stream of the person says when the job has finished, and
 * the attempt is read then; a slow poll runs beside it, so that a lost event or a stream that
 * is not open does not leave the answer pending. Returns the function that stops both.
 */
export function watchAttempt(options: WatchOptions): () => void {
	const send = options.fetch ?? fetch;
	let stopped = false;

	async function read() {
		if (stopped) return;
		try {
			const response = await send(
				`/courses/${options.courseId}/study/attempt/${options.attemptId}`,
				{
					headers: { accept: 'application/json' }
				}
			);
			if (!response.ok || stopped) return;
			const state = (await response.json()) as AttemptState;
			if (state.status === 'resolved') {
				stopped = true;
				cleanup();
				options.onstate(state);
			}
		} catch {
			// The next event or poll tries again.
		}
	}

	const open = options.eventSource ?? ((url: string) => new EventSource(url));
	let source: ReturnType<typeof open> | undefined;
	try {
		source = open('/events');
		const heard = (event: Event) => {
			try {
				const body = JSON.parse((event as MessageEvent<string>).data) as {
					data?: { kind?: string; entityId?: string };
				};
				if (body.data?.kind === 'study.check' && body.data.entityId === options.attemptId) {
					void read();
				}
			} catch {
				// Not an event of ours.
			}
		};
		source.addEventListener('job.succeeded', heard);
		source.addEventListener('job.failed', heard);
	} catch {
		source = undefined;
	}
	const timer = setInterval(() => void read(), options.pollMs ?? 2000);

	function cleanup() {
		clearInterval(timer);
		source?.close();
	}

	return () => {
		stopped = true;
		cleanup();
	};
}
