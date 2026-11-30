import {
	generateAuthenticationOptions,
	verifyAuthenticationResponse,
	type AuthenticationResponseJSON,
	type AuthenticatorTransportFuture,
	type PublicKeyCredentialRequestOptionsJSON
} from '@simplewebauthn/server';
import { error, json, type RequestEvent } from '@sveltejs/kit';
import {
	findPasskeyCredential,
	listPasskeyCredentials,
	setPasskeyCounter,
	type Db
} from '@teach/db';
import { isAPIError } from 'better-auth/api';
import type { Redis } from 'ioredis';
import { z } from 'zod';
import { STEP_UP_MINUTES, STEP_UP_REQUIRED } from '#lib/step-up.ts';
import type { Auditor } from './audit.ts';
import { addressOf } from './client-ip.ts';
import type { Auth } from './config.ts';
import { rateLimits, type Limiter } from './rate-limit.ts';
import type { SecurityEvents } from './security-events.ts';

// The step-up check: a sensitive action needs a passkey assertion or an email
// code from the last ten minutes, proved by the session that asks. The proof is
// kept here, in Redis under the prefix of Better Auth, bound to the person and to
// the session and gone after ten minutes. Nothing the browser holds counts.
//
// An action asks with `await requireStepUp(event)`, which throws a 403 whose
// `code` is `step_up_required` unless the session has proved itself. The page
// that sent the action opens the confirmation dialog on that answer and sends
// the action again. The passkey and the code are checked here and not by the
// sign-in endpoints of Better Auth, because those start a new session and set a
// new cookie, and a confirmation must leave the session as it is.
//
// For later work, which asks for the check before: changing the address of a
// person (the admin's change of an address), deleting a course, deleting an
// account, and changing the keys of a model provider.

const windowMs = STEP_UP_MINUTES * 60 * 1000;
const challengeSeconds = 5 * 60;

/** The transports a browser knows. A stored value outside the list is left out of the challenge. */
const transports: ReadonlySet<string> = new Set([
	'ble',
	'cable',
	'hybrid',
	'internal',
	'nfc',
	'smart-card',
	'usb'
]);

export type StepUpMethod = 'passkey' | 'code';

/** Why a confirmation did not happen. The browser is told this word and nothing more. */
export type StepUpFailure =
	/** Too many tries in a short time. */
	| 'rate_limited'
	/** The person has no passkey to ask for. */
	| 'no_passkey'
	/** The challenge is gone or was used already: a challenge answers once, within five minutes. */
	| 'challenge_expired'
	/** The answer did not verify, or came from a passkey that is not the person's. The two look the same. */
	| 'passkey_not_accepted'
	/** What was sent is not six digits. */
	| 'bad_format'
	/** Not the code, or no longer valid. The two look the same. */
	| 'wrong_code'
	/** The code has no tries left. */
	| 'too_many_attempts'
	| 'failed';

/** A confirmation that did not happen. */
export type StepUpRefusal = { ok: false; reason: StepUpFailure; retryAfterSeconds?: number };

export type StepUpResult = { ok: true } | StepUpRefusal;

export interface StepUpDeps {
	db: Db;
	redis: Redis;
	/** The prefix of every key of Better Auth in Redis. */
	keyPrefix: string;
	/** The site's URL: the origin of the passkeys, and their domain. */
	origin: string;
	auth: Auth;
	auditor: Auditor;
	limiter: Limiter;
	/** Told when the limit of tries is reached or a code is used up, once for each window. */
	events: SecurityEvents;
	/** A keyed hash, so that no identifier is written to Redis. */
	hashKey: (value: string) => string;
	/** Milliseconds since 1970. Tests set their own. */
	now?: () => number;
}

/** What the check reads of a request. */
export type StepUpEvent = Pick<RequestEvent, 'locals' | 'getClientAddress'>;

const proofSchema = z.object({
	userId: z.string(),
	sessionId: z.string(),
	at: z.number(),
	method: z.enum(['passkey', 'code'])
});

const challengeSchema = z.object({ userId: z.string(), challenge: z.string() });

// The parts of an assertion that the checks below need; the library looks at the rest.
const assertionSchema = z.looseObject({
	id: z.string().min(1).max(1024),
	response: z.looseObject({
		clientDataJSON: z.string(),
		authenticatorData: z.string(),
		signature: z.string()
	})
});

export function createStepUp(deps: StepUpDeps) {
	const { db, redis, keyPrefix, origin, auth, auditor, limiter, events, hashKey } = deps;
	const now = deps.now ?? Date.now;
	const rpID = new URL(origin).hostname;

	const proofKey = (userId: string, sessionId: string) =>
		`${keyPrefix}step-up:${hashKey(`${userId}:${sessionId}`)}`;
	const challengeKey = (sessionId: string) => `${keyPrefix}step-up-challenge:${hashKey(sessionId)}`;

	/** The person and session behind the request. Without both there is nothing to confirm. */
	function who(event: StepUpEvent): { userId: string; sessionId: string; email: string } {
		const { user, session } = event.locals;
		if (user === null || session === null) error(401, 'Sign in to continue');
		return { userId: user.id, sessionId: session.id, email: user.email };
	}

	/** Whether this session confirmed itself within the last ten minutes. */
	async function isFresh(userId: string, sessionId: string): Promise<boolean> {
		const stored = await redis.get(proofKey(userId, sessionId));
		if (stored === null) return false;
		let proof;
		try {
			proof = proofSchema.parse(JSON.parse(stored));
		} catch {
			return false;
		}
		// The key already names both, and the record says it again: a proof of another
		// session or person that ended up here by a mistake would still not count.
		if (proof.userId !== userId || proof.sessionId !== sessionId) return false;
		const age = now() - proof.at;
		return age >= 0 && age < windowMs;
	}

	async function remember(userId: string, sessionId: string, method: StepUpMethod) {
		const proof: z.infer<typeof proofSchema> = { userId, sessionId, at: now(), method };
		await redis.set(proofKey(userId, sessionId), JSON.stringify(proof), 'EX', STEP_UP_MINUTES * 60);
	}

	async function succeeded(event: StepUpEvent, userId: string, method: StepUpMethod) {
		await auditor.fromEvent(event, {
			action: 'auth.step_up.success',
			entityType: 'user',
			entityId: userId,
			detail: { method }
		});
		return { ok: true } as const;
	}

	async function failed(
		event: StepUpEvent,
		userId: string,
		method: StepUpMethod,
		reason: StepUpFailure
	): Promise<StepUpResult> {
		await auditor.fromEvent(event, {
			action: 'auth.step_up.failure',
			entityType: 'user',
			entityId: userId,
			detail: { method, reason }
		});
		return { ok: false, reason };
	}

	/**
	 * Counts a try. A try that is refused is not written down each time: the limit is the
	 * answer, and the audit log hears of it once for the window.
	 */
	async function withinLimit(event: StepUpEvent, userId: string): Promise<boolean> {
		const counter = `step-up-tries:${hashKey(userId)}`;
		if (await limiter.allow(counter, rateLimits.stepUpPerPerson)) return true;
		await events.rateLimited({
			limiter: 'step_up',
			counter,
			...rateLimits.stepUpPerPerson,
			address: addressOf(event),
			actorId: userId
		});
		return false;
	}

	const limited = (): StepUpRefusal => ({
		ok: false,
		reason: 'rate_limited',
		retryAfterSeconds: rateLimits.stepUpPerPerson.window
	});

	return {
		isFresh,

		/**
		 * Throws unless the session behind the request confirmed itself in the last
		 * ten minutes. The answer is a 403 whose body has the code `step_up_required`.
		 */
		async require(event: StepUpEvent): Promise<void> {
			const { userId, sessionId } = who(event);
			if (await isFresh(userId, sessionId)) return;
			error(403, 'Confirm that it is you to continue', { code: STEP_UP_REQUIRED });
		},

		/**
		 * The challenge for a passkey of the person who asks, and nobody else's: only
		 * their own passkeys may answer it. The challenge is kept for this session
		 * for five minutes and answers once.
		 */
		async passkeyOptions(
			event: StepUpEvent
		): Promise<{ ok: true; options: PublicKeyCredentialRequestOptionsJSON } | StepUpRefusal> {
			const { userId, sessionId } = who(event);
			if (!(await withinLimit(event, userId))) return limited();
			const credentials = await listPasskeyCredentials(db, userId);
			if (credentials.length === 0) return { ok: false, reason: 'no_passkey' };
			const options = await generateAuthenticationOptions({
				rpID,
				allowCredentials: credentials.map((credential) => ({
					id: credential.credentialId,
					transports: (credential.transports ?? '')
						.split(',')
						.filter((value) => transports.has(value)) as AuthenticatorTransportFuture[]
				})),
				// The same demand as the sign-in: the person is verified at the device.
				userVerification: 'required'
			});
			await redis.set(
				challengeKey(sessionId),
				JSON.stringify({ userId, challenge: options.challenge }),
				'EX',
				challengeSeconds
			);
			return { ok: true, options };
		},

		/**
		 * Checks the answer of the browser to the challenge against the passkeys of
		 * the person who asks. The session stays what it is: no new session starts
		 * and no cookie is set.
		 */
		async confirmWithPasskey(event: StepUpEvent, body: unknown): Promise<StepUpResult> {
			const { userId, sessionId } = who(event);
			if (!(await withinLimit(event, userId))) return limited();

			// Used up by the try, right or wrong, so that a challenge cannot be tried twice.
			const stored = await redis.getdel(challengeKey(sessionId));
			let challenge;
			try {
				challenge = challengeSchema.parse(JSON.parse(stored ?? ''));
			} catch {
				return failed(event, userId, 'passkey', 'challenge_expired');
			}
			if (challenge.userId !== userId) return failed(event, userId, 'passkey', 'challenge_expired');

			const response = assertionSchema.safeParse(
				typeof body === 'object' && body !== null && 'response' in body ? body.response : null
			);
			if (!response.success) return failed(event, userId, 'passkey', 'passkey_not_accepted');
			// Only the passkeys of this person are looked at. A credential of another person
			// is not found, and the answer is the one for a credential nobody has.
			const credential = await findPasskeyCredential(db, userId, response.data.id);
			if (credential === undefined) return failed(event, userId, 'passkey', 'passkey_not_accepted');

			try {
				const verification = await verifyAuthenticationResponse({
					response: response.data as unknown as AuthenticationResponseJSON,
					expectedChallenge: challenge.challenge,
					expectedOrigin: origin,
					expectedRPID: rpID,
					credential: {
						id: credential.credentialId,
						publicKey: new Uint8Array(Buffer.from(credential.publicKey, 'base64')),
						counter: credential.counter,
						transports: (credential.transports ?? '')
							.split(',')
							.filter((value) => transports.has(value)) as AuthenticatorTransportFuture[]
					},
					requireUserVerification: true
				});
				if (!verification.verified) {
					return failed(event, userId, 'passkey', 'passkey_not_accepted');
				}
				await setPasskeyCounter(
					db,
					userId,
					credential.id,
					verification.authenticationInfo.newCounter
				);
			} catch {
				// A malformed answer, a wrong signature, another origin, a counter that went back.
				return failed(event, userId, 'passkey', 'passkey_not_accepted');
			}
			await remember(userId, sessionId, 'passkey');
			return succeeded(event, userId, 'passkey');
		},

		/**
		 * Checks a code that was mailed to the person's own address, through the same
		 * codes that the sign-in uses, with the same five tries for each. The code is used
		 * up by it, so that it cannot also sign someone in.
		 */
		async confirmWithCode(event: StepUpEvent, code: unknown): Promise<StepUpResult> {
			const { userId, sessionId, email } = who(event);
			if (!(await withinLimit(event, userId))) return limited();
			if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
				return failed(event, userId, 'code', 'bad_format');
			}
			try {
				await auth.api.checkVerificationOTP({ body: { email, type: 'sign-in', otp: code } });
			} catch (cause) {
				if (!isAPIError(cause)) throw cause;
				const reason = (cause.body as { code?: string } | undefined)?.code;
				if (reason === 'INVALID_OTP' || reason === 'OTP_EXPIRED') {
					return failed(event, userId, 'code', 'wrong_code');
				}
				if (reason === 'TOO_MANY_ATTEMPTS') {
					await events.lockout({
						userId,
						via: 'step_up',
						actorId: userId,
						address: addressOf(event)
					});
					return failed(event, userId, 'code', 'too_many_attempts');
				}
				return failed(event, userId, 'code', 'failed');
			}
			// Checking leaves a code valid, because other flows go on with it. This one is done.
			const context = await auth.$context;
			await context.internalAdapter.deleteVerificationByIdentifier(`sign-in-otp-${email}`);
			await remember(userId, sessionId, 'code');
			return succeeded(event, userId, 'code');
		}
	};
}

export type StepUp = ReturnType<typeof createStepUp>;

const statuses: Record<StepUpFailure, number> = {
	rate_limited: 429,
	no_passkey: 409,
	challenge_expired: 400,
	passkey_not_accepted: 400,
	bad_format: 400,
	wrong_code: 400,
	too_many_attempts: 403,
	failed: 400
};

/** The answer of an endpoint for a result: 200 when it worked, else a status and the reason as `code`. */
export function stepUpResponse(result: StepUpResult): Response {
	if (result.ok) return json({ ok: true });
	const headers: Record<string, string> =
		result.retryAfterSeconds === undefined
			? {}
			: { 'retry-after': String(result.retryAfterSeconds) };
	return json({ code: result.reason }, { status: statuses[result.reason], headers });
}
