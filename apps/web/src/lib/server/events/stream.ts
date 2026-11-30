import {
	compareEventIds,
	isEventId,
	parseEventMessage,
	pubsubKey,
	readEventsAfter,
	type Json,
	type StoredEvent
} from '@teach/jobs/events';
import type { Redis } from 'ioredis';

export interface EventStreamOptions {
	/** Channel names that the person is allowed to hear. */
	channels: readonly string[];
	/** The `Last-Event-ID` of a browser that reconnects: what it missed is sent first. */
	lastEventId?: string | undefined;
	/** Reads the log of the channels. */
	redis: Redis;
	/** A connection that is used for nothing but this stream; the stream closes it. */
	subscriber: Redis;
	heartbeatMs?: number;
	/**
	 * The stream ends after this long and the browser reconnects, which asks the session again:
	 * a person who signed out stops hearing within this time.
	 */
	maxLifetimeMs?: number;
	signal?: AbortSignal;
}

export const defaultHeartbeatMs = 15_000;
export const defaultMaxLifetimeMs = 5 * 60_000;
/** How long a browser waits before it reconnects, in milliseconds. */
export const retryMs = 3_000;
/** A reader that has this many frames waiting is too slow and is let go; it reconnects. */
const maxQueued = 1_000;

const encoder = new TextEncoder();

/** The type of an event as the browser sees it: names of our own, never a line break. */
const safeType = (type: string): string => (/^[\w.-]{1,64}$/.test(type) ? type : 'message');

/** One server-sent event. The data names the channel and carries what was published. */
export function frame(channel: string, event: StoredEvent): string {
	const data: Json = { channel, data: event.data };
	return `id: ${event.id}\nevent: ${safeType(event.type)}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * The body of an event stream: what is published to the channels from now on, and, for a
 * browser that reconnects, what it missed. The subscription is made before the log is read
 * and what arrives meanwhile is held back, so that nothing falls between the two, and an event
 * that is in both is sent once. A lost connection to Redis ends the stream, and the reconnect
 * of the browser fills the gap from the log.
 */
export function openEventStream(options: EventStreamOptions): ReadableStream<Uint8Array> {
	const { redis, subscriber } = options;
	const channels = [...options.channels];
	const byKey = new Map(channels.map((channel) => [pubsubKey(channel), channel]));
	const lastSent = new Map<string, string>();
	const replayFrom =
		options.lastEventId !== undefined && isEventId(options.lastEventId)
			? options.lastEventId
			: undefined;

	let closed = false;
	let held: { channel: string; event: StoredEvent }[] | undefined = [];
	let heartbeat: ReturnType<typeof setInterval> | undefined;
	let lifetime: ReturnType<typeof setTimeout> | undefined;
	let controllerRef: ReadableStreamDefaultController<Uint8Array> | undefined;

	const end = (final?: string): void => {
		if (closed) return;
		closed = true;
		clearInterval(heartbeat);
		clearTimeout(lifetime);
		options.signal?.removeEventListener('abort', onAbort);
		subscriber.removeAllListeners();
		subscriber.disconnect();
		try {
			if (final !== undefined) controllerRef?.enqueue(encoder.encode(final));
			controllerRef?.close();
		} catch {
			// The reader has gone already.
		}
	};
	const onAbort = (): void => end();

	const write = (text: string): void => {
		if (closed || controllerRef === undefined) return;
		if ((controllerRef.desiredSize ?? 1) <= 0) {
			end();
			return;
		}
		controllerRef.enqueue(encoder.encode(text));
	};

	const deliver = (channel: string, event: StoredEvent): void => {
		const before = lastSent.get(channel);
		if (before !== undefined && compareEventIds(event.id, before) <= 0) return;
		lastSent.set(channel, event.id);
		write(frame(channel, event));
	};

	return new ReadableStream<Uint8Array>(
		{
			async start(controller) {
				controllerRef = controller;
				if (options.signal?.aborted) return end();
				options.signal?.addEventListener('abort', onAbort, { once: true });

				if (replayFrom !== undefined) {
					for (const channel of channels) lastSent.set(channel, replayFrom);
				}

				subscriber.on('message', (key: string, message: string) => {
					const channel = byKey.get(key);
					const event = parseEventMessage(message);
					if (channel === undefined || event === undefined) return;
					if (held !== undefined) held.push({ channel, event });
					else deliver(channel, event);
				});
				// A reconnect of the subscriber means events may have been missed.
				subscriber.on('reconnecting', () => end());
				subscriber.on('error', () => {});

				write(`retry: ${retryMs}\n: connected\n\n`);
				try {
					await subscriber.subscribe(...byKey.keys());
					if (replayFrom !== undefined) {
						const missed: { channel: string; event: StoredEvent }[] = [];
						for (const channel of channels) {
							for (const event of await readEventsAfter(redis, channel, replayFrom)) {
								missed.push({ channel, event });
							}
						}
						missed.sort((a, b) => compareEventIds(a.event.id, b.event.id));
						for (const { channel, event } of missed) deliver(channel, event);
					}
				} catch {
					return end();
				}
				const heldEvents = held ?? [];
				held = undefined;
				for (const { channel, event } of heldEvents) deliver(channel, event);

				heartbeat = setInterval(
					() => write(': heartbeat\n\n'),
					options.heartbeatMs ?? defaultHeartbeatMs
				);
				lifetime = setTimeout(
					() => end('event: reconnect\ndata: {}\n\n'),
					options.maxLifetimeMs ?? defaultMaxLifetimeMs
				);
			},
			cancel() {
				end();
			}
		},
		new CountQueuingStrategy({ highWaterMark: maxQueued })
	);
}
