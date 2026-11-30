import type { AttemptState } from './types.ts';

/** What of an EventSource the wait uses, so that a test can stand in for it. */
export interface EventSourceLike {
	addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
	close(): void;
}

export interface WatchOptions<State = AttemptState> {
	courseId: string;
	attemptId: string;
	onstate: (state: State) => void;
	/** Where the state is read, when it is not the attempt of the session player. */
	path?: string;
	/** The kind of job whose end is heard on the event stream. Default: the queued check. */
	kind?: string;
	/** When the state is the one that was waited for. Default: the attempt has a verdict. */
	done?: (state: State) => boolean;
	fetch?: typeof fetch;
	/** Browsers have EventSource; a test passes its own. */
	eventSource?: (url: string) => EventSourceLike;
	/** How often the attempt is asked for when no event has come. */
	pollMs?: number;
}

/**
 * Waits for a queued check. The event stream of the person says when the job has finished, and
 * the attempt is read then; a slow poll runs beside it, so that a lost event or a stream that
 * is not open does not leave the answer pending. Returns the function that stops both.
 */
export function watchAttempt<State = AttemptState>(
	options: WatchOptions<NoInfer<State>>
): () => void {
	const send = options.fetch ?? fetch;
	let stopped = false;

	async function read() {
		if (stopped) return;
		try {
			const response = await send(
				options.path ?? `/courses/${options.courseId}/study/attempt/${options.attemptId}`,
				{
					headers: { accept: 'application/json' }
				}
			);
			if (!response.ok || stopped) return;
			const state = (await response.json()) as State;
			if (options.done ? options.done(state) : (state as AttemptState).status === 'resolved') {
				stopped = true;
				cleanup();
				options.onstate(state);
			}
		} catch {
			// The next event or poll tries again.
		}
	}

	const open: (url: string) => EventSourceLike =
		options.eventSource ?? ((url: string) => new EventSource(url));
	let source: ReturnType<typeof open> | undefined;
	try {
		source = open('/events');
		const heard = (event: MessageEvent<string>) => {
			try {
				const body = JSON.parse(event.data) as {
					data?: { kind?: string; entityId?: string };
				};
				if (
					body.data?.kind === (options.kind ?? 'study.check') &&
					body.data.entityId === options.attemptId
				) {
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
