import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { assertSecretIsOwn } from '@teach/config';
import { schema, type Db } from '@teach/db';
import { betterAuth } from 'better-auth';
import type { Redis } from 'ioredis';
import { authKeyPrefix, createAuthStorage, sessionSettings } from './storage';

export interface SessionEnderDeps {
	db: Db;
	redis: Redis;
	/** ORIGIN: the site's URL, the base URL of Better Auth. */
	origin: string;
	/** BETTER_AUTH_SECRET. */
	secret: string;
	/** Where the web app keeps its sessions; its default is the web app's. */
	keyPrefix?: string;
}

export interface SessionEnder {
	/** The sessions of a person that are live now. */
	liveSessions(userId: string): Promise<number>;
	/**
	 * Ends every session of a person: Better Auth removes them from the storage and records
	 * that sessions made before now are revoked, so a session that is not in the person's list
	 * stays dead as well. Resolves with the number of live sessions that were ended.
	 */
	endSessions(userId: string): Promise<number>;
}

/**
 * Better Auth with the session storage of the web app and nothing else: the same storage, key
 * prefix and session settings, no endpoints of the app and no plugins.
 */
export function createSessionAuth(deps: SessionEnderDeps) {
	const { db, redis, origin, secret, keyPrefix = authKeyPrefix } = deps;
	assertSecretIsOwn(origin, secret);
	return betterAuth({
		appName: 'teach',
		baseURL: origin,
		secret,
		database: drizzleAdapter(db, { provider: 'pg', schema }),
		secondaryStorage: createAuthStorage(redis, keyPrefix),
		telemetry: { enabled: false },
		emailAndPassword: { enabled: false },
		session: sessionSettings,
		advanced: { database: { generateId: false } }
	});
}

/**
 * Ends sessions for a process that is not the web server, such as the command line. It runs
 * Better Auth's own mechanics on the same storage the web app uses: an instance configured
 * with the same storage, key prefix and session settings and nothing else, whose internal
 * adapter does what its own endpoints do when they revoke sessions. The layout of the keys
 * is Better Auth's and is not repeated here.
 */
export function createSessionEnder(deps: SessionEnderDeps): SessionEnder {
	const auth = createSessionAuth(deps);

	return {
		async liveSessions(userId) {
			const { internalAdapter } = await auth.$context;
			return (await internalAdapter.listSessions(userId)).length;
		},
		async endSessions(userId) {
			const { internalAdapter } = await auth.$context;
			const live = await internalAdapter.listSessions(userId);
			await internalAdapter.deleteUserSessions(userId);
			return live.length;
		}
	};
}
