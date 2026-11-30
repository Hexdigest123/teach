import { error, type RequestEvent } from '@sveltejs/kit';
import type { Redis } from 'ioredis';
import { requireUser } from '../auth/guard.ts';
import { authorizeChannels, type ChannelDeps } from './authorize.ts';
import { openEventStream, type EventStreamOptions } from './stream.ts';

export interface ServeDeps extends ChannelDeps {
	redis: Redis;
	/** A new connection for one stream. */
	subscriber(): Redis;
	stream?: Pick<EventStreamOptions, 'heartbeatMs' | 'maxLifetimeMs'>;
}

type ServeEvent = Pick<RequestEvent, 'locals' | 'url' | 'request' | 'isDataRequest'>;

/**
 * GET /events?channel=user:<id>&channel=course:<id>. Without `channel` the person hears their
 * own channel. The session is checked first, then every channel; one that is not theirs gives
 * 403 for the whole request. `Last-Event-ID` (what a browser sends when it reconnects) replays
 * what the channels logged since.
 */
export function serveEvents(event: ServeEvent, deps: ServeDeps): Promise<Response> {
	const user = requireUser(event);
	return respond(event, user, deps);
}

async function respond(
	event: ServeEvent,
	user: { id: string },
	deps: ServeDeps
): Promise<Response> {
	const decision = await authorizeChannels(user, event.url.searchParams.getAll('channel'), deps);
	if (!decision.ok) {
		if (decision.reason === 'bad_request') error(400, 'Not a channel');
		error(403, 'Not your channel');
	}

	const body = openEventStream({
		...deps.stream,
		channels: decision.channels,
		lastEventId: event.request.headers.get('last-event-id') ?? undefined,
		redis: deps.redis,
		subscriber: deps.subscriber(),
		signal: event.request.signal
	});
	return new Response(body, {
		headers: {
			'content-type': 'text/event-stream; charset=utf-8',
			'cache-control': 'no-store',
			// A proxy that buffers would hold the events back.
			'x-accel-buffering': 'no'
		}
	});
}
