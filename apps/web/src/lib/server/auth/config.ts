import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { passkey } from '@better-auth/passkey';
import { redisStorage } from '@better-auth/redis-storage';
import type { RequestEvent } from '@sveltejs/kit';
import { assertSecretIsOwn } from '@teach/config';
import { isTimeZone, locales, normaliseDisplayName, normaliseEmail } from '@teach/core';
import { findUserByEmail, findUserById, schema, type Db, type UserSummary } from '@teach/db';
import { MailError, type MailMessage, type Mailer } from '@teach/mail';
import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from 'better-auth/api';
import { emailOTP } from 'better-auth/plugins';
import { sveltekitCookies } from 'better-auth/svelte-kit';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { createAuditor } from './audit.ts';
import { clientIp, ipAddressSettings } from './client-ip.ts';
import { cookieOnlySession } from './cookie-only-session.ts';
import { invitationPlugin } from './invitation-plugin.ts';
import { createInvitationAcceptor, createInvitationOpener } from './invitations.ts';
import { createKeyedHasher } from './keyed-hash.ts';
import {
	codeAttempts,
	codeRequestMinimumMs,
	refusalMinimumMs,
	codeValidMinutes,
	createLimiter,
	rateLimits
} from './rate-limit.ts';
import { createSecurityEvents, type Limited } from './security-events.ts';
import { createStepUp } from './step-up.ts';

const DAY = 24 * 60 * 60;

/** The endpoints that end a session; the audit entry needs the person from before they ran. */
const sessionEndingPaths: ReadonlySet<string> = new Set([
	'/sign-out',
	'/revoke-session',
	'/revoke-sessions',
	'/revoke-other-sessions'
]);

/** The messages that tell a person about a change to their account's security. */
type SecurityMail = 'new-passkey' | 'code-sign-in' | 'sign-in-code';

/**
 * What can be said about a failed send without saying who it was for. SMTP
 * errors carry the recipient in their message, so only the name of the error
 * and its short code, such as ECONNECTION, are kept.
 */
function failureReason(cause: unknown): string {
	if (cause instanceof MailError) return `${cause.name}:${cause.reason}`;
	if (!(cause instanceof Error)) return 'unknown';
	const code = (cause as { code?: unknown }).code;
	return typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? code : cause.name;
}

/**
 * The endpoints that take an identifier, and the reasons for which Better Auth
 * refuses it. For each endpoint they are one answer from outside: that a code is
 * used up or has run out says that the address has a code, and so an account, and
 * a passkey that is known and answered wrongly differs from one that is not known.
 * The answer is the same status and body for every reason, and it takes at least
 * `refusalMinimumMs` however the refusal came about.
 */
const uniformRefusals: Record<
	string,
	{
		reasons: ReadonlySet<unknown>;
		status: 'BAD_REQUEST' | 'UNAUTHORIZED';
		answer: { message: string; code: string };
	}
> = {
	'/sign-in/email-otp': {
		reasons: new Set(['INVALID_OTP', 'OTP_EXPIRED', 'TOO_MANY_ATTEMPTS']),
		status: 'BAD_REQUEST',
		answer: { message: 'Invalid OTP', code: 'INVALID_OTP' }
	},
	'/passkey/verify-authentication': {
		reasons: new Set(['PASSKEY_NOT_FOUND', 'AUTHENTICATION_FAILED']),
		status: 'UNAUTHORIZED',
		answer: { message: 'Authentication failed', code: 'AUTHENTICATION_FAILED' }
	}
};

/** Which limit a path of Better Auth is counted for, by name. */
function limitedBy(path: string): Limited {
	if (path === '/email-otp/send-verification-otp') return 'code_request_ip';
	if (path === '/sign-in/email-otp') return 'sign_in_ip';
	if (path === '/passkey/verify-authentication') return 'passkey_sign_in_ip';
	if (path === '/passkey/generate-authenticate-options') return 'passkey_options_ip';
	return 'requests_ip';
}

/** Waits until a request that began at `started` has taken `minimumMs`. */
async function takeAtLeast(started: number | undefined, minimumMs: number): Promise<void> {
	const wait = minimumMs - (performance.now() - (started ?? 0));
	if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
}

/** The answer to a passkey that cannot be added, because its credential id is held already. */
const passkeyNotAdded = { message: 'This passkey could not be added', code: 'PASSKEY_NOT_ADDED' };

const sessionScopes: Record<string, 'one' | 'all' | 'others'> = {
	'/revoke-session': 'one',
	'/revoke-sessions': 'all',
	'/revoke-other-sessions': 'others'
};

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
	/** The clock of the step-up check, in milliseconds since 1970. Tests set their own. */
	now?: () => number;
}

/**
 * Better Auth, configured so that accounts exist only through invitations:
 * the one door is the `acceptInvitation` endpoint of the invitation plugin.
 * Everything else that could create a user is refused at the one place all of
 * them pass, the database hook, and the HTTP paths of sign-up answer 404
 * because handler.ts forwards only the paths the app uses.
 */
export function createAuthServices(deps: AuthDeps) {
	const { db, redis, mailer, origin, secret, keyPrefix = 'auth:', getRequestEvent, now } = deps;
	// Whoever calls this, the secret of .env.example does not sign the cookies of a site on https.
	assertSecretIsOwn(origin, secret);
	const secure = origin.startsWith('https://');

	const storage = redisStorage({ client: redis, keyPrefix });
	const limiter = createLimiter(storage);
	const hashIp = createKeyedHasher(secret, 'audit-ip');
	const hashKey = createKeyedHasher(secret, 'rate-limit');
	const auditor = createAuditor({ db, hashIp });
	const events = createSecurityEvents({ redis, keyPrefix, auditor, hashKey });
	const settingsLink = `${origin}/settings`;

	// Who an ended session belonged to: the session is gone when the audit entry is written.
	const sessionOwners = new WeakMap<object, string>();
	// When an attempt to sign in began, so that a refusal can take a minimum time.
	const attemptStarts = new WeakMap<object, number>();

	/**
	 * Mails the person about a change to their account's security, in their
	 * language and time zone. A message that cannot be sent must not undo what
	 * happened or fail the request that caused it: the failure is logged
	 * without the address, written to the audit log, and not thrown.
	 */
	async function announce(
		userId: string,
		kind: SecurityMail,
		address: string | null,
		compose: (person: UserSummary) => MailMessage
	): Promise<void> {
		try {
			const person = await findUserById(db, userId);
			if (person === undefined) return;
			await mailer.send(compose(person));
		} catch (cause) {
			const reason = failureReason(cause);
			console.error(
				JSON.stringify({ level: 'error', event: 'security_mail_failed', kind, reason })
			);
			try {
				await auditor.record({
					actorId: userId,
					action: 'auth.mail.failed',
					entityType: 'user',
					entityId: userId,
					detail: { kind, reason },
					address
				});
			} catch {
				console.error(
					JSON.stringify({ level: 'error', event: 'security_mail_audit_failed', kind })
				);
			}
		}
	}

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
				'/sign-in/email-otp': rateLimits.codeVerificationPerIp,
				'/passkey/verify-authentication': rateLimits.passkeyVerificationPerIp,
				'/passkey/generate-authenticate-options': rateLimits.passkeyOptionsPerIp
			},
			// The count that Better Auth keeps itself in secondary storage, kept here so that the
			// audit log hears when it refuses a request, and so that no address is in Redis in clear.
			// Better Auth names the counter `<address>|<path>`, with the address as it reads it from
			// the header that the server writes: an IPv4 address as it is, an IPv6 address as its /64
			// network. The counter is named by the keyed hash of that, which is the hash that the
			// entries of the audit log carry, so the networks are counted as before.
			customStorage: {
				async consume(key, rule) {
					const at = key.indexOf('|');
					const address = key.slice(0, at);
					const path = key.slice(at + 1);
					const counter = `ip:${hashIp(address)}|${path}`;
					if (await limiter.allow(counter, rule)) return { allowed: true, retryAfter: null };
					await events.rateLimited({
						limiter: limitedBy(path),
						counter,
						...rule,
						address
					});
					return { allowed: false, retryAfter: rule.window };
				}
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
				if (Object.hasOwn(uniformRefusals, ctx.path)) {
					attemptStarts.set(ctx.context, performance.now());
					return;
				}
				if (ctx.path === '/email-otp/send-verification-otp') {
					attemptStarts.set(ctx.context, performance.now());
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
					const counter = `code-address:${hashKey(email)}`;
					const allowed = await limiter.allow(counter, rateLimits.codeRequestPerAddress);
					if (!allowed) {
						const headers = ctx.request?.headers ?? ctx.headers;
						await events.rateLimited({
							limiter: 'code_request_address',
							counter,
							...rateLimits.codeRequestPerAddress,
							address: headers === undefined ? null : clientIp(headers)
						});
						throw new APIError(
							'TOO_MANY_REQUESTS',
							{ message: 'Too many requests. Please try again later.' },
							{ 'X-Retry-After': String(rateLimits.codeRequestPerAddress.window) }
						);
					}
					return;
				}
				if (ctx.path === '/update-user' || ctx.path === '/passkey/verify-registration') {
					// A name, of a person or of a passkey, is stored as the app writes names everywhere:
					// trimmed, 1 to 60 characters. A passkey does not have to have one.
					const body: unknown = ctx.body;
					if (
						typeof body === 'object' &&
						body !== null &&
						'name' in body &&
						body.name !== undefined
					) {
						const { name } = body;
						if (typeof name !== 'string' || normaliseDisplayName(name) !== name) {
							throw new APIError('BAD_REQUEST', {
								code: 'INVALID_NAME',
								message: 'The name is not valid'
							});
						}
					}
					return;
				}
				if (sessionEndingPaths.has(ctx.path)) {
					const found = await getSessionFromCtx(ctx);
					if (found !== null) sessionOwners.set(ctx.context, found.user.id);
				}
			}),

			// What happened is written down after it happened, and only if it worked.
			after: createAuthMiddleware(async (ctx) => {
				const returned: unknown = ctx.context.returned;
				const uniform = Object.hasOwn(uniformRefusals, ctx.path)
					? uniformRefusals[ctx.path]
					: undefined;
				if (uniform !== undefined && isAPIError(returned)) {
					const body: unknown = returned.body;
					const reason =
						typeof body === 'object' && body !== null && 'code' in body ? body.code : null;
					if (!uniform.reasons.has(reason)) return;
					// Written down before the minimum time is waited for, so that it adds none to it.
					const headers = ctx.request?.headers ?? ctx.headers;
					const address = headers === undefined ? null : clientIp(headers);
					if (reason === 'TOO_MANY_ATTEMPTS') {
						const email: unknown = (ctx.body as { email?: unknown } | undefined)?.email;
						const person =
							typeof email === 'string'
								? await findUserByEmail(db, normaliseEmail(email))
								: undefined;
						if (person !== undefined)
							await events.lockout({ userId: person.id, via: 'sign_in', address });
					}
					if (ctx.path === '/passkey/verify-authentication') {
						await events.signInFailed({ method: 'passkey', address });
					}
					await takeAtLeast(attemptStarts.get(ctx.context), refusalMinimumMs);
					const refusal = new APIError(uniform.status, uniform.answer);
					// A request is answered with the status of the error that Better Auth threw first,
					// whatever an after hook throws in its place, so it gets a response of its own.
					if (ctx.request === undefined) throw refusal;
					return Response.json(uniform.answer, { status: refusal.statusCode });
				}
				if (ctx.path === '/email-otp/send-verification-otp' && !isAPIError(returned)) {
					// The answer is the same for an address with an account and one without, and so is its time.
					await takeAtLeast(attemptStarts.get(ctx.context), codeRequestMinimumMs);
					return;
				}
				if (returned === undefined || isAPIError(returned)) return;
				const headers = ctx.request?.headers ?? ctx.headers;
				const address = headers === undefined ? null : clientIp(headers);
				const signedIn = ctx.context.newSession?.user;

				switch (ctx.path) {
					case '/sign-in/email-otp':
					case '/passkey/verify-authentication': {
						if (signedIn === undefined) return;
						const byCode = ctx.path === '/sign-in/email-otp';
						await auditor.record({
							actorId: signedIn.id,
							action: byCode ? 'auth.sign_in.code' : 'auth.sign_in.passkey',
							entityType: 'user',
							entityId: signedIn.id,
							address
						});
						// A sign-in with a code is announced, because a code can be read by someone else.
						if (byCode) {
							await ctx.context.runInBackgroundOrAwait(
								announce(signedIn.id, 'code-sign-in', address, (person) => ({
									to: person.email,
									kind: 'code-sign-in',
									locale: person.locale,
									data: { at: new Date(), timeZone: person.timeZone, settingsLink }
								}))
							);
						}
						return;
					}
					case '/passkey/verify-registration': {
						const owner = ctx.context.session?.user;
						const added = returned as { id: string; name?: string | null; deviceType: string };
						if (owner === undefined) return;
						await auditor.record({
							actorId: owner.id,
							action: 'auth.passkey.add',
							entityType: 'passkey',
							entityId: added.id,
							detail: { device_type: added.deviceType },
							address
						});
						await ctx.context.runInBackgroundOrAwait(
							announce(owner.id, 'new-passkey', address, (person) => ({
								to: person.email,
								kind: 'new-passkey',
								locale: person.locale,
								data: {
									deviceName: added.name ? added.name : null,
									at: new Date(),
									timeZone: person.timeZone,
									settingsLink
								}
							}))
						);
						return;
					}
					case '/sign-out':
					case '/revoke-session':
					case '/revoke-sessions':
					case '/revoke-other-sessions': {
						const userId = sessionOwners.get(ctx.context);
						if (userId === undefined) return;
						await auditor.record({
							actorId: userId,
							action: ctx.path === '/sign-out' ? 'auth.sign_out' : 'auth.session.revoke',
							entityType: 'user',
							entityId: userId,
							detail: ctx.path === '/sign-out' ? undefined : { scope: sessionScopes[ctx.path] },
							address
						});
					}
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
				authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
				registration: {
					// A credential id is the id of the passkey in the authenticator, and is unique. Asked
					// for a second time it is refused with one calm answer, whoever the first holder is,
					// and not with the error of the database. The id is the one inside the attestation,
					// which the authenticator signed, and not the one the request names.
					afterVerification: async ({ ctx, verification }) => {
						const id = verification.registrationInfo?.credential.id;
						if (id === undefined) return;
						const held = await ctx.context.adapter.findOne({
							model: 'passkey',
							where: [{ field: 'credentialID', value: id }]
						});
						if (held !== null) throw new APIError('BAD_REQUEST', passkeyNotAdded);
					}
				}
			}),
			emailOTP({
				otpLength: 6,
				expiresIn: codeValidMinutes * 60,
				allowedAttempts: codeAttempts,
				// An address without an account gets no account and no mail.
				disableSignUp: true,
				storeOTP: 'hashed',
				// Sent after the answer is decided, and a failure is logged and written down without
				// the address, and does not fail the request.
				async sendVerificationOTP({ email, otp, type }, ctx) {
					if (type !== 'sign-in') return;
					const person = await findUserByEmail(db, normaliseEmail(email));
					if (person === undefined) return;
					const headers = ctx?.request?.headers ?? ctx?.headers;
					await announce(
						person.id,
						'sign-in-code',
						headers === undefined ? null : clientIp(headers),
						(recipient) => ({
							to: recipient.email,
							kind: 'sign-in-code',
							locale: recipient.locale,
							data: { code: otp, expiresInMinutes: codeValidMinutes }
						})
					);
				}
			}),
			invitationPlugin({ db, hashIp }),
			// The cookie is the one carrier of a session: its token is not in the bodies of the answers.
			cookieOnlySession(),
			// Last, so that it sees the cookies every other plugin sets.
			...(getRequestEvent === undefined ? [] : [sveltekitCookies(getRequestEvent)])
		]
	});

	const openInvitation = createInvitationOpener({ db, limiter, hashKey, events });

	const acceptInvitation = createInvitationAcceptor(auth);

	const stepUp = createStepUp({
		db,
		redis,
		keyPrefix,
		origin,
		auth,
		auditor,
		limiter,
		events,
		hashKey,
		now
	});

	return {
		auth,
		storage,
		limiter,
		hashIp,
		auditor,
		securityEvents: events,
		openInvitation,
		acceptInvitation,
		stepUp
	};
}

export type AuthServices = ReturnType<typeof createAuthServices>;
export type Auth = AuthServices['auth'];
