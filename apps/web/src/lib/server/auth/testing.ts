import { randomBytes } from 'node:crypto';
import { parseEnv } from '@teach/config';
import { createInvitation } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import type { MailMessage, Mailer, MessageData } from '@teach/mail';
import type { Redis } from 'ioredis';
import { createRedis } from '../redis.ts';
import { clientIpHeader, withClientIp } from './client-ip.ts';
import { createAuthServices, type AuthServices } from './config.ts';
import { handleAuthRequest } from './handler.ts';

// Helpers for the tests of the authentication code. They run the real Better
// Auth handler in this process against a throwaway database and Redis keys of
// their own, and record the mail instead of sending it.

export const testOrigin = 'http://localhost:5173';

export interface RecordingMailer extends Mailer {
	readonly sent: MailMessage[];
	/** Resolves with the messages once at least `count` were sent, or fails after `timeoutMs`. */
	waitFor(count: number, timeoutMs?: number): Promise<MailMessage[]>;
	/** Makes the next `send` fail. */
	failNext(error: Error): void;
}

export function recordingMailer(): RecordingMailer {
	const sent: MailMessage[] = [];
	let failure: Error | undefined;
	return {
		sent,
		send(message) {
			if (failure !== undefined) {
				const error = failure;
				failure = undefined;
				return Promise.reject(error);
			}
			sent.push(message);
			return Promise.resolve();
		},
		verify: () => Promise.resolve(),
		close: () => {},
		failNext(error) {
			failure = error;
		},
		async waitFor(count, timeoutMs = 2_000) {
			const deadline = Date.now() + timeoutMs;
			while (sent.length < count) {
				if (Date.now() > deadline) {
					throw new Error(`Expected ${count} messages, got ${sent.length}`);
				}
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			return sent;
		}
	};
}

export interface TestAuth extends AuthServices {
	database: TestDatabase;
	redis: Redis;
	mailer: RecordingMailer;
	/** The prefix of every key this instance keeps in Redis. */
	keyPrefix: string;
	origin: string;
	secret: string;
	/** Removes the database and this instance's keys. */
	cleanup: () => Promise<void>;
}

export async function createTestAuth(
	options: {
		origin?: string;
		mailer?: RecordingMailer;
		/** A logical database of Redis of its own, for a test that empties all of it. */
		redisDatabase?: number;
		/** BETTER_AUTH_SECRET; a random one by default. */
		secret?: string;
	} = {}
): Promise<TestAuth> {
	const { REDIS_URL } = parseEnv(process.env, ['REDIS_URL']);
	const database = await createTestDatabase();
	const redisUrl = new URL(REDIS_URL);
	if (options.redisDatabase !== undefined) redisUrl.pathname = `/${options.redisDatabase}`;
	const redis = createRedis(redisUrl.href);
	const mailer = options.mailer ?? recordingMailer();
	// Unique, so that tests never touch the keys of anything else that uses Redis.
	const keyPrefix = `auth:test-${randomBytes(6).toString('hex')}:`;
	const origin = options.origin ?? testOrigin;
	const secret = options.secret ?? randomBytes(32).toString('base64');

	const services = createAuthServices({
		db: database.db,
		redis,
		mailer,
		origin,
		secret,
		keyPrefix
	});

	return {
		...services,
		database,
		redis,
		mailer,
		keyPrefix,
		origin,
		secret,
		cleanup: async () => {
			// Only this instance's keys.
			const keys = await redis.keys(`${keyPrefix}*`);
			if (keys.length > 0) await redis.del(...keys);
			redis.disconnect();
			await database.drop();
		}
	};
}

let counter = 0;
/** An address that no other test uses, and an IP address likewise. */
export const uniqueEmail = (name = 'person') =>
	`${name}.${Date.now().toString(36)}.${++counter}@example.org`;
export const uniqueIp = () => {
	const n = Math.floor(Math.random() * 2 ** 24);
	return `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
};

export interface CallOptions {
	method?: 'GET' | 'POST';
	body?: unknown;
	/** The `Cookie` header, as `cookieOf` makes it. */
	cookie?: string;
	/** The client address the server would have put on the request. */
	ip?: string;
	/** Headers the client sends, which may include forged ones. */
	headers?: Record<string, string>;
	/** Sent as the Origin header; the site's own by default. */
	requestOrigin?: string | null;
}

/** Builds the request, with the client address the server would have put on it. */
function requestFor(t: TestAuth, path: string, options: CallOptions): Request {
	const { method = options.body === undefined ? 'GET' : 'POST', requestOrigin = t.origin } =
		options;
	const headers = new Headers(options.headers);
	if (options.body !== undefined) headers.set('content-type', 'application/json');
	if (options.cookie !== undefined) headers.set('cookie', options.cookie);
	if (requestOrigin !== null) headers.set('origin', requestOrigin);
	return new Request(`${t.origin}/api/auth${path}`, {
		method,
		headers,
		body: options.body === undefined ? undefined : JSON.stringify(options.body)
	});
}

/** A request the way a browser makes it: through the front door, which checks the path. */
export function call(t: TestAuth, path: string, options: CallOptions = {}): Promise<Response> {
	return handleAuthRequest(t.auth, requestFor(t, path, options), options.ip ?? uniqueIp());
}

/** The same request handed to Better Auth's handler itself, as if no path were blocked. */
export function callHandler(
	t: TestAuth,
	path: string,
	options: CallOptions = {}
): Promise<Response> {
	return t.auth.handler(withClientIp(requestFor(t, path, options), options.ip ?? uniqueIp()));
}

/** The `Cookie` header for the cookies a response sets; cookies it deletes are left out. */
export function cookieOf(response: Response): string {
	return response.headers
		.getSetCookie()
		.map((line) => line.split(';')[0] ?? '')
		.filter((pair) => !pair.endsWith('='))
		.join('; ');
}

export async function jsonOf(response: Response): Promise<Record<string, unknown>> {
	return (await response.json()) as Record<string, unknown>;
}

export interface TestPerson {
	id: string;
	email: string;
	/** The `Cookie` header that carries the session. */
	cookie: string;
	/** The `Set-Cookie` lines the server sent when the session started. */
	setCookie: string[];
}

/**
 * Invites an address and accepts the invitation through the plugin, as the
 * page of the invitation link will: the way an account comes to be.
 */
export async function createPerson(
	t: TestAuth,
	options: { email?: string; name?: string; role?: 'admin' | 'member'; ip?: string } = {}
): Promise<TestPerson> {
	const email = options.email ?? uniqueEmail();
	const { token } = await createInvitation(
		t.database.db,
		{ email, role: options.role ?? 'member' },
		{ id: null },
		new Date()
	);
	const response = await t.auth.api.acceptInvitation({
		body: { token, name: options.name ?? 'Test Person' },
		headers: new Headers({ [clientIpHeader]: options.ip ?? uniqueIp() }),
		asResponse: true
	});
	if (!response.ok) throw new Error(`The invitation was refused: ${await response.text()}`);
	const body = (await response.json()) as { user: { id: string } };
	return {
		id: body.user.id,
		email,
		cookie: cookieOf(response),
		setCookie: response.headers.getSetCookie()
	};
}

/** The code in a mailed sign-in message. */
export function codeIn(message: MailMessage | undefined): string {
	if (message?.kind !== 'sign-in-code') throw new Error('The message is not a sign-in code');
	return (message.data as MessageData['sign-in-code']).code;
}

/** Asks for a code the way the sign-in page will, and returns the one that was mailed. */
export async function requestCode(t: TestAuth, email: string, ip = uniqueIp()): Promise<string> {
	const before = t.mailer.sent.length;
	const response = await call(t, '/email-otp/send-verification-otp', {
		body: { email, type: 'sign-in' },
		ip
	});
	if (response.status !== 200) throw new Error(`The code was refused: ${response.status}`);
	// The mails are sent after the answer, so a notice about an earlier step can arrive between
	// the request and its code: take the code for this address, not whatever comes next.
	const isCode = (message: MailMessage) =>
		message.kind === 'sign-in-code' && message.to.toLowerCase() === email.toLowerCase();
	for (let count = before + 1; ; count += 1) {
		const found = (await t.mailer.waitFor(count)).slice(before).find(isCode);
		if (found !== undefined) return codeIn(found);
	}
}
