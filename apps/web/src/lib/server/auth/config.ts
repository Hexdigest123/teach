import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { passkey } from '@better-auth/passkey';
import { redisStorage } from '@better-auth/redis-storage';
import type { RequestEvent } from '@sveltejs/kit';
import { isTimeZone, locales, normaliseEmail } from '@teach/core';
import { findUserByEmail, schema, type Db } from '@teach/db';
import type { Mailer } from '@teach/mail';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { emailOTP } from 'better-auth/plugins';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { ipAddressSettings } from './client-ip.ts';
import { invitationPlugin } from './invitation-plugin.ts';
import { createInvitationOpener } from './invitations.ts';
import { createKeyedHasher } from './keyed-hash.ts';
import { codeAttempts, codeValidMinutes, createLimiter, rateLimits } from './rate-limit.ts';

const DAY = 24 * 60 * 60;

export interface AuthDeps {
	db: Db;
	redis: Redis;
	mailer: Mailer;
	/** The site's URL. It is the base URL of Better Auth and the origin and domain of passkeys. */
	origin: string;
	/** BETTER_AUTH_SECRET. */
	secret: string;
	/** Prefix of every key Better Auth and the limiters keep in Redis. */
	keyPrefix?: string;
	/**
	 * Copies the cookies that Better Auth sets onto the SvelteKit response, so
	 * that form actions and server code can sign people in. Without a request,
	 * as in tests, there is nothing to copy them to.
	 */
	getRequestEvent?: () => RequestEvent;
}

/**
 * Better Auth, configured so that accounts exist only through invitations:
 * the one door is the `acceptInvitation` endpoint of the invitation plugin.
 * Everything else that could create a user is refused at the one place all of
 * them pass, the database hook, and the HTTP paths of sign-up answer 404
 * because handler.ts forwards only the paths the app uses.
 */
export function createAuthServices(deps: AuthDeps) {
	const { db, redis, mailer, origin, secret, keyPrefix = 'auth:', getRequestEvent } = deps;
	const secure = origin.startsWith('https://');

	const storage = redisStorage({ client: redis, keyPrefix });
	const limiter = createLimiter(storage);
	const hashIp = createKeyedHasher(secret, 'audit-ip');
	const hashKey = createKeyedHasher(secret, 'rate-limit');

	const auth = betterAuth({
		appName: 'teach',
		baseURL: origin,
		secret,
		database: drizzleAdapter(db, { provider: 'pg', schema }),
		// Sessions and the counters of Better Auth's own limiter live here.
		secondaryStorage: storage,
		telemetry: { enabled: false },

		// There are no passwords: sign-in is a passkey or a code sent by mail.
		emailAndPassword: { enabled: false },

		user: {
			additionalFields: {
				// Never settable by a request, however it is phrased.
				role: { type: 'string', required: true, defaultValue: 'member', input: false },
				locale: {
					type: 'string',
					required: true,
					defaultValue: 'de',
					validator: { input: z.enum(locales) }
				},
				timeZone: {
					type: 'string',
					required: true,
					defaultValue: 'UTC',
					validator: { input: z.string().refine(isTimeZone) }
				}
			}
		},

		// Thirty days, renewed when the session is used after a day of not being used.
		session: { expiresIn: 30 * DAY, updateAge: DAY },
		// Codes are kept in PostgreSQL, as the plan says, and not in Redis.
		verification: { storeInDatabase: true },

		advanced: {
			// PostgreSQL makes the ids: uuidv7().
			database: { generateId: false },
			useSecureCookies: secure,
			defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure },
			// The same checks in tests as in production.
			disableCSRFCheck: false,
			disableOriginCheck: false,
			ipAddress: ipAddressSettings,
			// A code is mailed without making the request wait for the mail server,
			// so the answer takes as long for an address that has no account.
			backgroundTasks: { handler: (promise) => void promise }
		},

		rateLimit: {
			enabled: true,
			storage: 'secondary-storage',
			customRules: {
				'/email-otp/send-verification-otp': rateLimits.codeRequestPerIp,
				'/sign-in/email-otp': rateLimits.codeVerificationPerIp
			}
		},

		databaseHooks: {
			user: {
				create: {
					// Every route to a new user passes here, and none is allowed: the
					// invitation plugin inserts its users itself.
					before: () => {
						throw new APIError('FORBIDDEN', {
							code: 'ACCOUNTS_BY_INVITATION_ONLY',
							message: 'Accounts are created by invitation only'
						});
					}
				}
			}
		},

		hooks: {
			before: createAuthMiddleware(async (ctx) => {
				if (ctx.path !== '/email-otp/send-verification-otp') return;
				const body: unknown = ctx.body;
				const email =
					typeof body === 'object' &&
					body !== null &&
					'email' in body &&
					typeof body.email === 'string'
						? normaliseEmail(body.email)
						: undefined;
				if (email === undefined) return;
				// Counted for every address, so the answer does not tell which have accounts.
				const allowed = await limiter.allow(
					`code-address:${hashKey(email)}`,
					rateLimits.codeRequestPerAddress
				);
				if (!allowed) {
					throw new APIError(
						'TOO_MANY_REQUESTS',
						{ message: 'Too many requests. Please try again later.' },
						{ 'X-Retry-After': String(rateLimits.codeRequestPerAddress.window) }
					);
				}
			})
		},

		plugins: [
			passkey({
				rpID: new URL(origin).hostname,
				rpName: 'teach',
				origin,
				// Discoverable credentials, so the browser can offer them in the email
				// field, and a check of the person at the device.
				authenticatorSelection: { residentKey: 'required', userVerification: 'required' }
			}),
			emailOTP({
				otpLength: 6,
				expiresIn: codeValidMinutes * 60,
				allowedAttempts: codeAttempts,
				// An address without an account gets no account and no mail.
				disableSignUp: true,
				storeOTP: 'hashed',
				async sendVerificationOTP({ email, otp, type }) {
					if (type !== 'sign-in') return;
					const person = await findUserByEmail(db, normaliseEmail(email));
					if (person === undefined) return;
					await mailer.send({
						to: person.email,
						kind: 'sign-in-code',
						locale: person.locale,
						data: { code: otp, expiresInMinutes: codeValidMinutes }
					});
				}
			}),
			invitationPlugin({ db, hashIp }),
			// Last, so that it sees the cookies every other plugin sets.
			...(getRequestEvent === undefined ? [] : [sveltekitCookies(getRequestEvent)])
		]
	});

	const openInvitation = createInvitationOpener({ db, limiter, hashKey });

	return { auth, storage, limiter, hashIp, openInvitation };
}

export type AuthServices = ReturnType<typeof createAuthServices>;
export type Auth = AuthServices['auth'];
