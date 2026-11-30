import type { Redis } from 'ioredis';
import type { AuditInput, Auditor } from './audit.ts';
import { codeValidMinutes } from './rate-limit.ts';

/** What refused a request, by name. */
export type Limited =
	| 'code_request_address'
	| 'code_request_ip'
	| 'sign_in_ip'
	| 'passkey_sign_in_ip'
	| 'passkey_options_ip'
	| 'invitation_link'
	| 'step_up'
	| 'requests_ip';

export interface SecurityEventsDeps {
	redis: Redis;
	/** The prefix of every key of Better Auth in Redis. */
	keyPrefix: string;
	auditor: Auditor;
	/** A keyed hash, so that the name of a counter, which may hold an address, is not kept in Redis. */
	hashKey: (value: string) => string;
}

/** How long a failed passkey sign-in from one network is written down once. */
const failedSignInWindow = 15 * 60;

/**
 * What goes wrong at the doors of the app, written to the audit log without a row for
 * every try: a flood of wrong codes or refused requests must not become a flood of rows.
 * Each kind of event is written once for the thing it happened to and a window, which
 * Redis remembers with SET NX and a lifetime. An entry has the keyed hash of the address
 * of the client, and never the address, the code or the id of a passkey.
 *
 * Writing an entry never fails the request that caused it: a failure is logged without
 * what it was about.
 */
export function createSecurityEvents({ redis, keyPrefix, auditor, hashKey }: SecurityEventsDeps) {
	async function once(key: string, windowSeconds: number, entry: AuditInput): Promise<void> {
		const marker = `${keyPrefix}audit-once:${key}`;
		try {
			const first = await redis.set(marker, '1', 'EX', Math.max(1, Math.ceil(windowSeconds)), 'NX');
			if (first !== 'OK') return;
			try {
				await auditor.record(entry);
			} catch (cause) {
				// Not written: the next one may be.
				await redis.del(marker);
				throw cause;
			}
		} catch (cause) {
			console.error(
				JSON.stringify({
					level: 'error',
					event: 'security_event_failed',
					action: entry.action,
					reason: cause instanceof Error ? cause.name : 'unknown'
				})
			);
		}
	}

	return {
		/** A limit refused a request. Written once for each counter and window. */
		rateLimited(input: {
			limiter: Limited;
			counter: string;
			window: number;
			max: number;
			address?: string | null;
			actorId?: string | null;
		}): Promise<void> {
			// A window of seconds would write a row every ten seconds of a flood.
			return once(
				`rate-limited:${hashKey(input.counter)}`,
				Math.max(input.window, failedSignInWindow),
				{
					actorId: input.actorId ?? null,
					action: 'auth.rate_limited',
					detail: { limiter: input.limiter, window_seconds: input.window, max: input.max },
					address: input.address
				}
			);
		},

		/**
		 * The attempts of a code are used up. Written once for a person in the time a code is
		 * valid; the entry is about the person whose code it is.
		 */
		lockout(input: {
			userId: string;
			via: 'sign_in' | 'step_up';
			actorId?: string | null;
			address?: string | null;
		}): Promise<void> {
			return once(`lockout:${input.via}:${input.userId}`, codeValidMinutes * 60, {
				actorId: input.actorId ?? null,
				action: 'auth.lockout',
				entityType: 'user',
				entityId: input.userId,
				detail: { method: 'code', via: input.via },
				address: input.address
			});
		},

		/** A sign-in with a passkey failed. Written once for a network in a window. */
		signInFailed(input: { method: 'passkey'; address?: string | null }): Promise<void> {
			const network = auditor.hashAddress(input.address) ?? 'unknown';
			return once(`sign-in-failed:${input.method}:${network}`, failedSignInWindow, {
				actorId: null,
				action: 'auth.sign_in.failed',
				detail: { method: input.method },
				address: input.address
			});
		}
	};
}

export type SecurityEvents = ReturnType<typeof createSecurityEvents>;
