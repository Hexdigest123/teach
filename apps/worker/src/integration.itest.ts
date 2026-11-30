import { spawn, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { acceptInvitation, createInvitation, getJobRun } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { createJobSystem, type JobSystem } from '@teach/jobs/queue';
import { extractCode, waitForMessage } from '@teach/mail/testing';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDefinitions } from './testing/definitions';
import {
	countEffects,
	deleteKeys,
	makeEffectTable,
	startTestWorker,
	testPrefix,
	testRedisUrl,
	waitFor
} from './testing/support';

// M3 integration test. A job is enqueued through the real Redis and PostgreSQL; the worker, a
// real process, is killed with SIGKILL in the middle of it and started again; and a browser
// stand-in follows the progress over the event stream of a running dev server, signed in with
// the code that Mailpit received. The job ends exactly once, and the stream tells the story.
//
// Needs the Compose stack (PostgreSQL, Redis, Mailpit). Redis database 10, keys of its own.

const port = Number(process.env.E2E_PORT ?? 4108);
const origin = `http://localhost:${port}`;
const webDirectory = fileURLToPath(new URL('../../web', import.meta.url));
const redisUrl = testRedisUrl();

interface Heard {
	id: string;
	type: string;
	channel: string;
	data: { status?: string; done?: number | null; attempt?: number };
}

let database: TestDatabase;
let redis: Redis;
let system: JobSystem;
let server: ChildProcess | undefined;
const children: ChildProcess[] = [];
const prefix = testPrefix();
let userId = '';
let cookie = '';

/** Reads an event stream into `heard` until the connection ends or `stop` is called. */
function follow(path: string, headers: Record<string, string> = {}) {
	const heard: Heard[] = [];
	const controller = new AbortController();
	const done = (async () => {
		const response = await fetch(`${origin}${path}`, {
			headers: { cookie, ...headers },
			signal: controller.signal
		});
		if (!response.ok || response.body === null) throw new Error(`stream: ${response.status}`);
		const decoder = new TextDecoder();
		let buffer = '';
		for await (const chunk of response.body) {
			buffer += decoder.decode(chunk as Uint8Array, { stream: true });
			for (let end = buffer.indexOf('\n\n'); end >= 0; end = buffer.indexOf('\n\n')) {
				const block = buffer.slice(0, end);
				buffer = buffer.slice(end + 2);
				const field = (name: string) =>
					block
						.split('\n')
						.find((line) => line.startsWith(`${name}: `))
						?.slice(name.length + 2);
				const id = field('id');
				const type = field('event');
				const data = field('data');
				if (id === undefined || type === undefined || data === undefined) continue;
				const parsed = JSON.parse(data) as { channel: string; data: Heard['data'] };
				heard.push({ id, type, channel: parsed.channel, data: parsed.data });
			}
		}
	})().catch(() => {});
	return { heard, stop: () => controller.abort(), done };
}

async function signIn(email: string): Promise<string> {
	const headers = { origin, 'content-type': 'application/json' };
	const since = new Date();
	const asked = await fetch(`${origin}/api/auth/email-otp/send-verification-otp`, {
		method: 'POST',
		headers,
		body: JSON.stringify({ email, type: 'sign-in' })
	});
	if (!asked.ok) throw new Error(`the code was refused: ${asked.status}`);
	const code = extractCode(
		await waitForMessage(email, { since, subject: /sign-in code|Anmeldecode/i })
	);
	const signedIn = await fetch(`${origin}/api/auth/sign-in/email-otp`, {
		method: 'POST',
		headers,
		body: JSON.stringify({ email, otp: code })
	});
	if (!signedIn.ok) throw new Error(`the sign-in was refused: ${signedIn.status}`);
	return signedIn.headers
		.getSetCookie()
		.map((line) => line.split(';')[0])
		.join('; ');
}

beforeAll(async () => {
	database = await createTestDatabase();
	await makeEffectTable(database);
	redis = new Redis(redisUrl);
	system = createJobSystem({
		db: database.db,
		redisUrl,
		definitions: testDefinitions,
		prefix
	});

	// A person with an account, as an accepted invitation makes it.
	const email = `worker.${crypto.randomUUID()}@example.test`;
	const now = new Date();
	const { token } = await createInvitation(
		database.db,
		{ email, role: 'member' },
		{ id: null },
		now
	);
	const accepted = await acceptInvitation(database.db, token, now, { name: 'Stream Person' });
	userId = accepted.user.id;

	server = spawn('bunx', ['vite', 'dev', '--port', String(port), '--strictPort'], {
		cwd: webDirectory,
		env: {
			...process.env,
			DATABASE_URL: database.url,
			REDIS_URL: redisUrl,
			ORIGIN: origin,
			ADMIN_EMAIL: ''
		},
		stdio: 'ignore'
	});
	await waitFor(
		async () => {
			try {
				return (await fetch(`${origin}/health`)).ok || undefined;
			} catch {
				return undefined;
			}
		},
		'the dev server',
		80_000
	);
	cookie = await signIn(email);
});

afterAll(async () => {
	for (const child of children.splice(0)) child.kill('SIGKILL');
	server?.kill('SIGTERM');
	await system?.close();
	if (redis !== undefined) {
		// The session the dev server kept for the person, and the queue and event keys of this run.
		const index = `auth:active-sessions-${userId}`;
		const sessions = JSON.parse((await redis.get(index)) ?? '[]') as { token: string }[];
		await redis.unlink(index, ...sessions.map((entry) => `auth:${entry.token}`));
		await deleteKeys(redis, `${prefix}:*`, `evt:*${userId}`);
		redis.disconnect();
	}
	await database?.drop();
});

describe('a job over the real queue, a killed worker and the event stream', () => {
	it('completes exactly once, and the stream follows it from start to end', async () => {
		const stream = follow('/events');
		await waitFor(() => Promise.resolve(stream.heard.length >= 0 || undefined), 'the stream');
		await new Promise((resolve) => setTimeout(resolve, 500));

		const queued = await system.enqueue(
			'test.effect',
			{ token: 'integration', steps: 12, stepMs: 250 },
			{ entityId: crypto.randomUUID(), userId }
		);
		expect(queued.outcome).toBe('queued');

		const first = startTestWorker({ databaseUrl: database.url, redisUrl, prefix, children });
		await first.ready;
		await waitFor(
			() =>
				Promise.resolve(
					stream.heard.filter((e) => e.type === 'job.progress').length >= 3 || undefined
				),
			'progress over the stream'
		);
		first.process.kill('SIGKILL');
		await first.exit;
		const seenBeforeKill = stream.heard.length;
		expect((await getJobRun(database.db, queued.jobRunId))?.status).toBe('running');
		expect(await countEffects(database, queued.jobRunId)).toBe(0);

		const second = startTestWorker({ databaseUrl: database.url, redisUrl, prefix, children });
		await second.ready;
		await waitFor(
			() => Promise.resolve(stream.heard.some((e) => e.type === 'job.succeeded') || undefined),
			'the end of the job over the stream',
			40_000
		);

		const row = await getJobRun(database.db, queued.jobRunId);
		expect(row?.status).toBe('succeeded');
		expect(row?.attemptCount).toBe(2);
		expect(await countEffects(database, queued.jobRunId)).toBe(1);

		const types = stream.heard.map((e) => e.type);
		expect(types.filter((type) => type === 'job.queued')).toHaveLength(1);
		expect(types.filter((type) => type === 'job.started')).toHaveLength(2);
		expect(types.filter((type) => type === 'job.succeeded')).toHaveLength(1);
		expect(stream.heard.length).toBeGreaterThan(seenBeforeKill);
		expect(stream.heard.every((e) => e.channel === `user:${userId}`)).toBe(true);

		// A browser that reconnects with the id of its last event hears what it missed, once.
		const lastSeen = stream.heard[2]?.id;
		expect(lastSeen).toBeDefined();
		const resumed = follow('/events', { 'last-event-id': lastSeen ?? '' });
		await waitFor(
			() => Promise.resolve(resumed.heard.some((e) => e.type === 'job.succeeded') || undefined),
			'the replay'
		);
		expect(resumed.heard.map((e) => e.id)).toEqual(stream.heard.slice(3).map((e) => e.id));

		// The same work again does not run again.
		const again = await system.enqueue(
			'test.effect',
			{ token: 'integration', steps: 12, stepMs: 250 },
			{ entityId: row?.entityId ?? '', userId }
		);
		expect(again.outcome).toBe('done');

		stream.stop();
		resumed.stop();
		second.process.kill('SIGTERM');
		expect(await second.exit).toBe(0);
		await Promise.all([stream.done, resumed.done]);
	}, 90_000);
});
