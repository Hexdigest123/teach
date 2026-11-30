/** At most `max` events in `window` seconds, counted from the first event. */
export interface RateRule {
	window: number;
	max: number;
}

/**
 * The limits of docs/08. Better Auth's limiter enforces the two per address
 * and the one on verifying, because it keys on IP address and path. The per
 * address limit and the limit on opening an invitation link need the body or
 * a route that Better Auth does not own, so `createLimiter` counts them.
 */
export const rateLimits = {
	/** Requests for a code, per address. Counted for every address, known or not. */
	codeRequestPerAddress: { window: 15 * 60, max: 3 },
	/** Requests for a code, per IP address. */
	codeRequestPerIp: { window: 60 * 60, max: 10 },
	/**
	 * Attempts to sign in with a code, per IP address. The limit that counts is
	 * `codeAttempts`; this one only keeps a client from hammering the endpoint,
	 * and is far above what a person needs.
	 */
	codeVerificationPerIp: { window: 15 * 60, max: 30 },
	/**
	 * Tries to sign in with a passkey, per IP address: the answers of the authenticator that are
	 * checked, right or wrong. The same thirty as for a code. A person makes one in a sign-in.
	 */
	passkeyVerificationPerIp: { window: 15 * 60, max: 30 },
	/**
	 * Challenges for a passkey sign-in, per IP address. The sign-in page asks for one when it
	 * opens, for the autofill of the address field, and for another when the button is pressed,
	 * so sixty are thirty visits of the page in a quarter of an hour, which nobody makes.
	 */
	passkeyOptionsPerIp: { window: 15 * 60, max: 60 },
	/** Opening an invitation link, per IP address. */
	invitationOpenPerIp: { window: 60 * 60, max: 10 },
	/**
	 * Tries to confirm it is them, for a sensitive action: challenges, passkey answers and
	 * codes together. The limit that counts for codes is `codeAttempts`; this one keeps a
	 * stolen session from asking without end.
	 */
	stepUpPerPerson: { window: 15 * 60, max: 30 }
} as const satisfies Record<string, RateRule>;

/** Wrong guesses per code. The sixth attempt is refused even with the right code. */
export const codeAttempts = 5;
export const codeValidMinutes = 10;

/**
 * A refused sign-in, with a code or with a passkey, takes at least this long, in
 * milliseconds. Checking a code that exists takes a few database round trips more than
 * finding that there is none, and the difference would tell an address with an account
 * from one without. The same goes for a passkey that is known.
 */
export const refusalMinimumMs = 100;

/**
 * An answer to a request for a code takes at least this long, in milliseconds, for every
 * address. The plugin does a little more for an address that has no account, and deletes
 * the code it made, and the answer should not tell. The mail is sent after the answer is
 * decided and is not part of this time. The request takes a few milliseconds and, in the
 * slowest of the two hundred that were measured, sixteen; this is far above that.
 */
export const codeRequestMinimumMs = 150;

/** A counter that expires; `increment` creates it at 1 with the given lifetime and is atomic. */
export interface Counter {
	increment(key: string, ttlSeconds: number): Promise<number>;
}

export interface Limiter {
	/** Counts one event and tells whether it is within the rule. */
	allow(key: string, rule: RateRule): Promise<boolean>;
}

export function createLimiter(counter: Counter): Limiter {
	return {
		async allow(key, rule) {
			return (await counter.increment(key, rule.window)) <= rule.max;
		}
	};
}
