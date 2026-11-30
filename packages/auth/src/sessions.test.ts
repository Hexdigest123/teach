import { randomBytes } from 'node:crypto';
import { createInvitation, acceptInvitation, schema } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { betterAuth } from 'better-auth';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authKeyPrefix, createAuthStorage, createSessionEnder, sessionSettings } from './index';

// Redis database 11 is the one of these tests; nothing else uses it, and only the keys under
// the prefix of each test file are ever removed.
const origin = 'http://localhost:5173';
const secret = randomBytes(32).toString('base64');

describe('ending the sessions of a person', () => {
	let database: TestDatabase;
	let redis: Redis;
	const keyPrefix = `${authKeyPrefix}test-${randomBytes(6).toString('hex')}:`;

	beforeAll(async () => {
		database = await createTestDatabase();
		const url = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
		url.pathname = '/11';
		redis = new Redis(url.href);
	});
	afterAll(async () => {
		const keys = await redis.keys(`${keyPrefix}*`);
		if (keys.length > 0) await redis.unlink(...keys);
		redis.disconnect();
		await database.drop();
	});

	// Better Auth as the web app starts it, as far as sessions go: the sessions are made by
	// its own code, the way the sign-in endpoints make them.
	const auth = () =>
		betterAuth({
			baseURL: origin,
			secret,
			database: drizzleAdapter(database.db, { provider: 'pg', schema }),
			secondaryStorage: createAuthStorage(redis, keyPrefix),
			telemetry: { enabled: false },
			session: sessionSettings,
			advanced: { database: { generateId: false } }
		});

	async function person(): Promise<string> {
		const email = `person.${randomBytes(4).toString('hex')}@example.test`;
		const now = new Date();
		const { token } = await createInvitation(
			database.db,
			{ email, role: 'member' },
			{ id: null },
			now
		);
		const { user } = await acceptInvitation(database.db, token, now, { name: 'Test Person' });
		return user.id;
	}

	async function signIn(userId: string): Promise<string> {
		const { internalAdapter } = await auth().$context;
		const session = await internalAdapter.createSession(userId);
		return session.token;
	}

	async function authenticates(token: string): Promise<boolean> {
		const { internalAdapter } = await auth().$context;
		return (await internalAdapter.findSession(token)) !== null;
	}

	const ender = () => createSessionEnder({ db: database.db, redis, origin, secret, keyPrefix });

	it('ends every session of that person and none of another', async () => {
		const first = await person();
		const second = await person();
		const firstTokens = [await signIn(first), await signIn(first), await signIn(first)];
		const secondToken = await signIn(second);
		expect(await Promise.all(firstTokens.map(authenticates))).toEqual([true, true, true]);
		expect(await ender().liveSessions(first)).toBe(3);

		expect(await ender().endSessions(first)).toBe(3);

		expect(await Promise.all(firstTokens.map(authenticates))).toEqual([false, false, false]);
		expect(await ender().liveSessions(first)).toBe(0);
		expect(await authenticates(secondToken)).toBe(true);
		expect(await ender().liveSessions(second)).toBe(1);
	});

	it('leaves a person who signs in afterwards signed in, and ending again ends only that one', async () => {
		const id = await person();
		await signIn(id);
		await ender().endSessions(id);
		// Better Auth refuses a session made before the moment of the ending, by the millisecond.
		await new Promise((resolve) => setTimeout(resolve, 5));
		const later = await signIn(id);
		expect(await authenticates(later)).toBe(true);
		expect(await ender().endSessions(id)).toBe(1);
		expect(await authenticates(later)).toBe(false);
	});

	it('ends a session that is no longer in the list of the person, as well', async () => {
		const id = await person();
		const token = await signIn(id);
		// The list that Better Auth keeps of a person's sessions is lost, the session itself is not.
		const lists = await redis.keys(`${keyPrefix}active-sessions-${id}`);
		expect(lists).toHaveLength(1);
		await redis.unlink(...lists);
		expect(await authenticates(token)).toBe(true);

		await ender().endSessions(id);

		expect(await authenticates(token)).toBe(false);
	});

	it('does nothing for a person who has no session', async () => {
		const id = await person();
		expect(await ender().endSessions(id)).toBe(0);
	});

	it('refuses the placeholder secret of .env.example for a site on https', () => {
		expect(() =>
			createSessionEnder({
				db: database.db,
				redis,
				origin: 'https://teach.example.org',
				secret: 'fake-secret-for-local-development-only-0123456789abcdef',
				keyPrefix
			})
		).toThrow(/BETTER_AUTH_SECRET/);
	});
});
