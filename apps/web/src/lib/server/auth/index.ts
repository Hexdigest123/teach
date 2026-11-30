import { BETTER_AUTH_SECRET, ORIGIN } from '$app/env/private';
import { getRequestEvent } from '$app/server';
import { getDb, getMailer, getRedis } from '../connections.ts';
import { createAuthServices, type AuthServices } from './config.ts';

let services: AuthServices | undefined;

/** Better Auth and what goes with it, created on first use from the validated environment. */
export function getAuthServices(): AuthServices {
	services ??= createAuthServices({
		db: getDb(),
		redis: getRedis(),
		mailer: getMailer(),
		origin: ORIGIN,
		secret: BETTER_AUTH_SECRET,
		getRequestEvent
	});
	return services;
}

export function getAuth(): AuthServices['auth'] {
	return getAuthServices().auth;
}
