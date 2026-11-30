import { isStageKind, type JobLite, type JobStatus } from './stages.ts';

/** What of an EventSource the view uses, so that a test can stand in for it. */
export interface EventSourceLike {
	addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
	close(): void;
}

export const jobEventTypes = [
	'job.queued',
	'job.started',
	'job.progress',
	'job.retrying',
	'job.succeeded',
	'job.failed'
] as const;

interface JobEventBody {
	data?: {
		jobRunId?: string;
		kind?: string;
		entityId?: string;
		status?: JobStatus;
		attempt?: number;
		done?: number | null;
		total?: number | null;
	};
}

/** The change one event makes to the jobs on screen. Events about other work change nothing. */
export function applyJobEvent(
	jobs: readonly JobLite[],
	type: string,
	body: JobEventBody
): { jobs: JobLite[]; reload: boolean } {
	const data = body.data;
	if (!data?.jobRunId || !data.kind || !isStageKind(data.kind) || !data.status)
		return { jobs: [...jobs], reload: false };
	const known = jobs.find((job) => job.id === data.jobRunId);
	// A step the page has not seen, or one that ended: the page asks the server for the rest
	// (the reason of a failure, the cost, the new steps that this one queued).
	const ended = type === 'job.succeeded' || type === 'job.failed' || type === 'job.retrying';
	if (!known) return { jobs: [...jobs], reload: true };
	const next = jobs.map((job): JobLite => {
		if (job.id !== data.jobRunId) return job;
		const progress =
			type === 'job.progress' && data.total
				? { done: data.done ?? 0, total: data.total }
				: ended
					? undefined
					: job.progress;
		return {
			...job,
			status: data.status!,
			attemptCount: data.attempt ?? job.attemptCount,
			progress
		};
	});
	return { jobs: next, reload: ended };
}

export interface WatchOptions {
	courseId: string;
	onevent: (type: string, body: JobEventBody) => void;
	/** Called when the stream drops: the page falls back to asking now and then. */
	onerror?: () => void;
	eventSource?: (url: string) => EventSourceLike;
}

/** Follows the course channel of the event stream. Returns the function that stops it. */
export function watchCourse(options: WatchOptions): () => void {
	const open = options.eventSource ?? ((url: string) => new EventSource(url));
	let source: EventSourceLike;
	try {
		source = open(`/events?channel=${encodeURIComponent(`course:${options.courseId}`)}`);
	} catch {
		options.onerror?.();
		return () => {};
	}
	for (const type of jobEventTypes) {
		source.addEventListener(type, (event) => {
			try {
				options.onevent(type, JSON.parse(event.data) as JobEventBody);
			} catch {
				// An event that does not decode says nothing.
			}
		});
	}
	source.addEventListener('error', () => options.onerror?.());
	return () => source.close();
}
