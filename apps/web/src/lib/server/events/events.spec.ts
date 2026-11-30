import { isHttpError, isRedirect } from '@sveltejs/kit';
import { parseEnv } from '@teach/config';
import { publishEvent, userChannel, courseChannel, logKey } from '@teach/jobs/events';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPerson, createTestAuth, type TestAuth, type TestPerson } from '../auth/testing.ts';
import { eventFor } from '../settings/testing.ts';
import { authorizeChannels, maxChannels } from './authorize.ts';
import { serveEvents, type ServeDeps } from './serve.ts';

// M3: "an event stream endpoint in web, fed by Redis". A person hears their own channels and
// nobody else's; the stream carries what the worker publishes, heartbeats, and picks up where a
// reconnecting browser left off. Redis database 11 belongs to this file; every channel here is
// a random one and only its own keys are removed, never the database.

const database = 11;
const member = (ids: string[]) => ({
	isCourseMember: (_user: string, course: string) => Promise.resolve(ids.includes(course))
});

let t: TestAuth;
let redis: Redis;
let ana: TestPerson;
let ben: TestPerson;
const opened: Redis[] = [];
const keys: string[] = [];

function deps(overrides: Partial<ServeDeps> = {}): ServeDeps {
	return {
		redis,
		subscriber: () => {
			const connection = redis.duplicate();
			opened.push(connection);
			return connection;
		},
		isCourseMember: () => Promise.resolve(false),
		stream: { heartbeatMs: 40 },
		...overrides
	};
}

async function thrown(run: () => Promise<unknown>): Promise<unknown> {
	try {
		await run();
	} catch (error) {
		return error;
	}
	return undefined;
}

/** Reads the body until `done` says the text so far is enough, or the time is up. */
async function readUntil(
	response: Response,
	done: (text: string) => boolean,
	timeoutMs = 5_000
): Promise<string> {
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	let text = '';
	const deadline = Date.now() + timeoutMs;
	try {
		while (!done(text)) {
			const left = deadline - Date.now();
			if (left <= 0) throw new Error(`timed out; got: ${text}`);
			const chunk = await Promise.race([
				reader.read(),
				new Promise<never>((_, reject) =>
					setTimeout(() => reject(new Error(`timed out; got: ${text}`)), left)
				)
			]);
			if (chunk.done) break;
			text += decoder.decode(chunk.value, { stream: true });
		}
	} finally {
		await reader.cancel().catch(() => {});
	}
	return text;
}

const published = async (channel: string, type: string, data: Record<string, unknown>) => {
	keys.push(logKey(channel));
	return publishEvent(redis, channel, type, data as never);
};

beforeAll(async () => {
	t = await createTestAuth({ redisDatabase: database });
	const { REDIS_URL } = parseEnv(process.env, ['REDIS_URL']);
	const url = new URL(REDIS_URL);
	url.pathname = `/${database}`;
	redis = new Redis(url.href);
	ana = await createPerson(t, { name: 'Ana' });
	ben = await createPerson(t, { name: 'Ben' });
});

afterAll(async () => {
	for (const connection of opened) connection.disconnect();
	if (keys.length > 0) await redis.unlink(...keys);
	redis.disconnect();
	await t.cleanup();
});

describe('the channels a person may follow', () => {
	const channelOfBen = () => userChannel(ben.id);

	it('are their own by default', async () => {
		expect(await authorizeChannels(ana, [], member([]))).toEqual({
			ok: true,
			channels: [userChannel(ana.id)]
		});
	});

	it('refuse the channel of another person, whatever role the asker has', async () => {
		expect(await authorizeChannels(ana, [channelOfBen()], member([]))).toEqual({
			ok: false,
			reason: 'forbidden'
		});
		const admin = { id: crypto.randomUUID() };
		expect(await authorizeChannels(admin, [channelOfBen()], member([]))).toMatchObject({
			ok: false
		});
	});

	it('refuse the whole request when one channel is not theirs', async () => {
		const mine = userChannel(ana.id);
		expect(await authorizeChannels(ana, [mine, channelOfBen()], member([]))).toMatchObject({
			ok: false,
			reason: 'forbidden'
		});
	});

	it('give a course channel to a member and to nobody else', async () => {
		const course = crypto.randomUUID();
		expect(await authorizeChannels(ana, [courseChannel(course)], member([course]))).toEqual({
			ok: true,
			channels: [courseChannel(course)]
		});
		expect(await authorizeChannels(ana, [courseChannel(course)], member([]))).toMatchObject({
			ok: false,
			reason: 'forbidden'
		});
	});

	it('refuse names that are not channels, and too many', async () => {
		for (const name of ['', 'user', 'user:x', 'admin:' + ana.id, `user:${ana.id}:extra`]) {
			expect(await authorizeChannels(ana, [name], member([]))).toEqual({
				ok: false,
				reason: 'bad_request'
			});
		}
		const many = Array.from({ length: maxChannels + 1 }, () => userChannel(ana.id));
		expect(await authorizeChannels(ana, many, member([]))).toMatchObject({ ok: false });
	});

	it('take a channel with capital letters as the same channel', async () => {
		const decision = await authorizeChannels(
			ana,
			[`user:${ana.id.toUpperCase()}`, userChannel(ana.id)],
			member([])
		);
		expect(decision).toEqual({ ok: true, channels: [userChannel(ana.id)] });
	});
});

describe('GET /events', () => {
	it('sends nobody who is not signed in past the session', async () => {
		const anonymous = await eventFor(t, { person: null, path: '/events' });
		const refused = await thrown(() => serveEvents(anonymous, deps()));
		expect(isRedirect(refused)).toBe(true);

		const json = await eventFor(t, {
			person: null,
			path: '/events',
			headers: { accept: 'application/json' }
		});
		const unauthorised = await thrown(() => serveEvents(json, deps()));
		expect(isHttpError(unauthorised) && unauthorised.status).toBe(401);
	});

	it('refuses the channel of another person with 403 and opens no connection', async () => {
		const before = opened.length;
		const event = await eventFor(t, {
			person: ben,
			path: `/events?channel=${encodeURIComponent(userChannel(ana.id))}`
		});
		const refused = await thrown(() => serveEvents(event, deps()));
		expect(isHttpError(refused) && refused.status).toBe(403);
		// A channel that nobody has gets the same answer.
		const nobody = await eventFor(t, {
			person: ben,
			path: `/events?channel=${encodeURIComponent(userChannel(crypto.randomUUID()))}`
		});
		const same = await thrown(() => serveEvents(nobody, deps()));
		expect(isHttpError(same) && same.status).toBe(403);
		expect(opened.length).toBe(before);

		// What was published to Ana is not heard by Ben on his own stream.
		const ours = await eventFor(t, { person: ben, path: '/events' });
		const response = await serveEvents(ours, deps());
		await new Promise((resolve) => setTimeout(resolve, 150));
		await published(userChannel(ana.id), 'job.progress', { secret: 'for ana' });
		await published(userChannel(ben.id), 'job.progress', { for: 'ben' });
		const text = await readUntil(response, (seen) => seen.includes('event: job.progress'));
		expect(text).toContain('"for":"ben"');
		expect(text).not.toContain('for ana');
	});

	it('refuses a course channel to someone who is not a member, with 403', async () => {
		const course = crypto.randomUUID();
		const event = await eventFor(t, {
			person: ana,
			path: `/events?channel=${encodeURIComponent(courseChannel(course))}`
		});
		const refused = await thrown(() => serveEvents(event, deps()));
		expect(isHttpError(refused) && refused.status).toBe(403);
		const ok = await serveEvents(event, deps(member([course])));
		expect(ok.status).toBe(200);
		await ok.body!.cancel();
	});

	it('answers 400 for a name that is not a channel', async () => {
		const event = await eventFor(t, { person: ana, path: '/events?channel=nonsense' });
		const refused = await thrown(() => serveEvents(event, deps()));
		expect(isHttpError(refused) && refused.status).toBe(400);
	});

	it('streams what is published, with heartbeats and no caching', async () => {
		const event = await eventFor(t, { person: ana, path: '/events' });
		const response = await serveEvents(event, deps());
		expect(response.headers.get('content-type')).toContain('text/event-stream');
		expect(response.headers.get('cache-control')).toBe('no-store');

		// Subscribed once the first comment has arrived and a heartbeat after it.
		const reading = readUntil(
			response,
			(text) => text.includes('event: job.succeeded') && text.includes(': heartbeat')
		);
		await new Promise((resolve) => setTimeout(resolve, 150));
		const id = await published(userChannel(ana.id), 'job.succeeded', { jobRunId: 'one' });
		const text = await reading;
		expect(text).toContain('retry: 3000');
		expect(text).toContain(`id: ${id}\nevent: job.succeeded\n`);
		expect(text).toContain(`"channel":"${userChannel(ana.id)}"`);
	});

	it('replays what a reconnecting browser missed, once, then goes on live', async () => {
		const channel = userChannel(ana.id);
		const first = await published(channel, 'job.progress', { n: 1 });
		await published(channel, 'job.progress', { n: 2 });
		await published(channel, 'job.progress', { n: 3 });

		const event = await eventFor(t, {
			person: ana,
			path: '/events',
			headers: { 'last-event-id': first }
		});
		const response = await serveEvents(event, deps());
		const reading = readUntil(response, (text) => text.includes('"n":4'));
		await new Promise((resolve) => setTimeout(resolve, 150));
		await published(channel, 'job.progress', { n: 4 });
		const text = await reading;

		expect(text).not.toContain('"n":1');
		for (const n of [2, 3, 4]) expect(text.split(`"n":${n}`)).toHaveLength(2);
		expect(text.indexOf('"n":2')).toBeLessThan(text.indexOf('"n":3'));
		expect(text.indexOf('"n":3')).toBeLessThan(text.indexOf('"n":4'));
	});

	it('ends after its lifetime, so that the browser asks the session again', async () => {
		const event = await eventFor(t, { person: ana, path: '/events' });
		const response = await serveEvents(
			event,
			deps({ stream: { heartbeatMs: 1_000, maxLifetimeMs: 100 } })
		);
		const text = await readUntil(response, () => false, 2_000).catch(
			(error: Error) => error.message
		);
		expect(text).toContain('event: reconnect');
	});

	it('closes its connection when the browser goes away', async () => {
		const before = opened.length;
		const controller = new AbortController();
		const base = await eventFor(t, { person: ana, path: '/events' });
		const event = {
			...base,
			request: new Request(base.url, { headers: base.request.headers, signal: controller.signal })
		};
		const response = await serveEvents(event, deps());
		const subscriber = opened[before];
		if (subscriber === undefined) throw new Error('no subscriber was opened');
		await readUntil(response, (text) => text.includes(': connected'));
		controller.abort();
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(subscriber.status).toBe('end');
	});
});
