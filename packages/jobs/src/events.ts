import type { Redis } from 'ioredis';

// The event channels. A channel belongs to a person or to a course. The worker publishes to
// them, and the event stream of the web app delivers what is published to the browsers that
// are allowed to hear it. Redis keeps nothing here that cannot be lost: pub/sub for the live
// part, and a short, capped log per channel so that a browser that was away for a moment, as
// on a reconnect, can ask for what it missed.

export type ChannelScope = 'user' | 'course';

export interface Channel {
	scope: ChannelScope;
	id: string;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const channelName = (scope: ChannelScope, id: string): string => `${scope}:${id}`;
export const userChannel = (userId: string): string => channelName('user', userId);
export const courseChannel = (courseId: string): string => channelName('course', courseId);

/** The channel a name stands for, or undefined when the name is not one of the two shapes. */
export function parseChannel(name: string): Channel | undefined {
	const separator = name.indexOf(':');
	if (separator < 0) return undefined;
	const scope = name.slice(0, separator);
	const id = name.slice(separator + 1).toLowerCase();
	if ((scope !== 'user' && scope !== 'course') || !uuid.test(id)) return undefined;
	return { scope, id };
}

/** The pub/sub channel and the key of the log of a named channel. */
export const pubsubKey = (channel: string): string => `evt:${channel}`;
export const logKey = (channel: string): string => `evt:log:${channel}`;

/** How many events a channel remembers, and for how long after the last one. */
export const logLength = 200;
export const logTtlSeconds = 3_600;

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** What is published, and what the stream delivers. `id` is the id of the entry in the log. */
export interface StoredEvent {
	id: string;
	type: string;
	data: Json;
}

// One script, so that the entry in the log and the message to the subscribers are in the same
// order for everyone. KEYS[1] the log; ARGV: channel, length, ttl, type (JSON), data (JSON).
const publishScript = `
local id = redis.call('XADD', KEYS[1], 'MAXLEN', '~', ARGV[2], '*', 'type', ARGV[4], 'data', ARGV[5])
redis.call('EXPIRE', KEYS[1], ARGV[3])
redis.call('PUBLISH', ARGV[1], '{"id":"' .. id .. '","type":' .. ARGV[4] .. ',"data":' .. ARGV[5] .. '}')
return id
`;

/** Publishes an event to a channel and returns its id. */
export async function publishEvent(
	redis: Redis,
	channel: string,
	type: string,
	data: Json
): Promise<string> {
	const id = await redis.eval(
		publishScript,
		1,
		logKey(channel),
		pubsubKey(channel),
		String(logLength * 2),
		String(logTtlSeconds),
		// Both are decoded by the browser and by this module; Lua only passes them on.
		JSON.stringify(type),
		JSON.stringify(data)
	);
	return String(id);
}

const entryId = /^\d+-\d+$/;

/** Whether the text is an id that the log gave. */
export const isEventId = (value: string): boolean => entryId.test(value);

/** Compares two ids of the log: negative when `a` is the older. */
export function compareEventIds(a: string, b: string): number {
	const [aTime = 0n, aSeq = 0n] = a.split('-').map(BigInt);
	const [bTime = 0n, bSeq = 0n] = b.split('-').map(BigInt);
	if (aTime !== bTime) return aTime < bTime ? -1 : 1;
	return aSeq === bSeq ? 0 : aSeq < bSeq ? -1 : 1;
}

/** Decodes a message of the pub/sub channel, or undefined for one that is not an event. */
export function parseEventMessage(message: string): StoredEvent | undefined {
	try {
		const value = JSON.parse(message) as Partial<StoredEvent>;
		if (typeof value.id !== 'string' || !isEventId(value.id)) return undefined;
		if (typeof value.type !== 'string' || value.data === undefined) return undefined;
		return { id: value.id, type: value.type, data: value.data };
	} catch {
		return undefined;
	}
}

/** The events of a channel after the given id, oldest first. */
export async function readEventsAfter(
	redis: Redis,
	channel: string,
	afterId: string,
	limit = logLength
): Promise<StoredEvent[]> {
	if (!isEventId(afterId)) return [];
	const entries = await redis.xrange(logKey(channel), `(${afterId}`, '+', 'COUNT', limit);
	const events: StoredEvent[] = [];
	for (const [id, fields] of entries) {
		const record: Record<string, string> = {};
		for (let i = 0; i + 1 < fields.length; i += 2) record[fields[i] ?? ''] = fields[i + 1] ?? '';
		try {
			events.push({
				id,
				type: JSON.parse(record.type ?? '""') as string,
				data: JSON.parse(record.data ?? 'null') as Json
			});
		} catch {
			// An entry that does not decode is skipped; nobody wrote one.
		}
	}
	return events;
}

// ---- Job events ----

export const jobEventTypes = [
	'job.queued',
	'job.started',
	'job.progress',
	'job.retrying',
	'job.succeeded',
	'job.failed'
] as const;
export type JobEventType = (typeof jobEventTypes)[number];

/** The data of an event about a job. It names the work and never carries what it was about. */
export interface JobEventData {
	[key: string]: Json;
	jobRunId: string;
	kind: string;
	entityType: string;
	entityId: string;
	courseId: string | null;
	status: 'queued' | 'running' | 'succeeded' | 'failed';
	attempt: number;
	done: number | null;
	total: number | null;
}

export interface JobEventTarget {
	userId: string | null;
	courseId: string | null;
}

/** The channels that hear of a job: its person, and its course. */
export function channelsOfJob(target: JobEventTarget): string[] {
	const channels: string[] = [];
	if (target.userId !== null) channels.push(userChannel(target.userId));
	if (target.courseId !== null) channels.push(courseChannel(target.courseId));
	return channels;
}

/** Publishes an event about a job to the channels that hear of it. Failing to publish never fails the job. */
export async function publishJobEvent(
	redis: Redis,
	target: JobEventTarget,
	type: JobEventType,
	data: JobEventData,
	onError: (error: unknown) => void = () => {}
): Promise<void> {
	await Promise.all(
		channelsOfJob(target).map((channel) =>
			publishEvent(redis, channel, type, data).catch((error: unknown) => {
				onError(error);
				return '';
			})
		)
	);
}
