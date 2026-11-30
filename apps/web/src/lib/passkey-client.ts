import {
	WebAuthnAbortService,
	WebAuthnError,
	browserSupportsWebAuthn,
	browserSupportsWebAuthnAutofill,
	startAuthentication,
	startRegistration,
	type PublicKeyCredentialCreationOptionsJSON,
	type PublicKeyCredentialRequestOptionsJSON
} from '@simplewebauthn/browser';

// Passkeys in the browser. Browser-only code: it talks to the paths of Better
// Auth that the app exposes (see exposedPaths in server/auth/handler.ts) and to
// the WebAuthn API, and imports nothing from the server.
//
//   if (!passkeysSupported()) ...                 // hide or explain the passkey buttons
//   const result = await authenticateWithPasskey();
//   if (result.ok) ...                            // signed in: the session cookie is set
//   else showMessageFor(result.reason);
//
// Neither function throws. The person is told what happened through `reason`.

const basePath = '/api/auth';

/** Why a sign-in with a passkey did not happen. */
export type AuthenticateFailure =
	/** The person dismissed the browser's dialog, or `signal` was aborted, or another ceremony started. Not an error: show nothing. */
	| 'cancelled'
	/** This browser has no WebAuthn, or, for `autofill`, no conditional mediation. */
	| 'unsupported'
	/** The server or the network refused, the passkey is not known, or the challenge expired (it lives five minutes). */
	| 'failed'
	/** Too many requests; `retryAfterSeconds` says how long to wait when the server said so. */
	| 'rate_limited';

/** Why a passkey was not added. */
export type RegisterFailure =
	| AuthenticateFailure
	/** The server did not accept the session: nobody is signed in, or the sign-in is more than a day old and a passkey can only be added after a recent one. Sign in again. */
	| 'no_session'
	/** This authenticator already holds a passkey for the account. */
	| 'already_registered';

export type PasskeyResult<Failure extends string> =
	{ ok: true } | { ok: false; reason: Failure; retryAfterSeconds?: number };

/** Whether this browser can use passkeys at all. */
export function passkeysSupported(): boolean {
	return browserSupportsWebAuthn();
}

/**
 * Whether the browser can offer passkeys in the autofill of an input, which is
 * what `authenticateWithPasskey({ autofill: true })` needs.
 */
export async function conditionalMediationSupported(): Promise<boolean> {
	try {
		return await browserSupportsWebAuthnAutofill();
	} catch {
		return false;
	}
}

interface Answer {
	ok: boolean;
	status: number;
	body: unknown;
	retryAfterSeconds?: number;
}

/** The seconds in a Retry-After style header, when it holds a positive whole number. */
function secondsIn(value: string | null): number | undefined {
	if (value === null || !/^\d+$/.test(value.trim())) return undefined;
	const seconds = Number(value);
	return seconds > 0 ? seconds : undefined;
}

/** What the server answered, or undefined when there was no answer: the network, or an aborted request. */
async function ask(
	path: string,
	init: RequestInit,
	signal: AbortSignal | undefined
): Promise<Answer | undefined> {
	try {
		const response = await fetch(`${basePath}${path}`, { ...init, signal });
		const body: unknown = await response.json().catch(() => null);
		return {
			ok: response.ok,
			status: response.status,
			body,
			retryAfterSeconds:
				secondsIn(response.headers.get('x-retry-after')) ??
				secondsIn(response.headers.get('retry-after'))
		};
	} catch {
		return undefined;
	}
}

function codeOf(body: unknown): string | undefined {
	return typeof body === 'object' &&
		body !== null &&
		'code' in body &&
		typeof body.code === 'string'
		? body.code
		: undefined;
}

/** A refused request as a failure. */
function refusal(
	answer: Answer | undefined,
	signal: AbortSignal | undefined
): { ok: false; reason: AuthenticateFailure; retryAfterSeconds?: number } {
	if (signal?.aborted) return { ok: false, reason: 'cancelled' };
	if (answer?.status === 429) {
		return { ok: false, reason: 'rate_limited', retryAfterSeconds: answer.retryAfterSeconds };
	}
	return { ok: false, reason: 'failed' };
}

/** The person said no, or the browser gave up waiting for them. */
function isCancellation(error: unknown): boolean {
	if (error instanceof WebAuthnError) {
		return (
			error.code === 'ERROR_CEREMONY_ABORTED' ||
			// The browser's own refusal, passed through: the name is the one of the DOMException.
			(error.code === 'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY' && error.name === 'NotAllowedError')
		);
	}
	return (
		error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'AbortError')
	);
}

/** Ends the browser's dialog when `signal` is aborted. Returns what removes the listener. */
function cancelOnAbort(signal: AbortSignal | undefined): () => void {
	if (signal === undefined) return () => {};
	const cancel = () => WebAuthnAbortService.cancelCeremony();
	signal.addEventListener('abort', cancel, { once: true });
	return () => signal.removeEventListener('abort', cancel);
}

export interface AuthenticateOptions {
	/**
	 * Wait in the background for the person to pick a passkey from the autofill
	 * of an input whose `autocomplete` ends in `webauthn`, instead of opening
	 * the browser's dialog. The page needs such an input, and
	 * `conditionalMediationSupported()` has to be true. Resolves when they pick
	 * one, with `cancelled` when the ceremony is ended by `signal` or by another
	 * call.
	 */
	autofill?: boolean;
	/** Aborting it ends the ceremony: the result is `cancelled`. */
	signal?: AbortSignal;
}

/**
 * Signs in with a passkey. On success the session cookie is set and `ok` is
 * true; the page then goes on to where the person wanted to be. Only one
 * ceremony runs at a time: a call ends the one that was waiting before it, so
 * a button can take over from the autofill without further care.
 */
export async function authenticateWithPasskey(
	options: AuthenticateOptions = {}
): Promise<PasskeyResult<AuthenticateFailure>> {
	const { autofill = false, signal } = options;
	if (!passkeysSupported()) return { ok: false, reason: 'unsupported' };
	if (autofill && !(await conditionalMediationSupported())) {
		return { ok: false, reason: 'unsupported' };
	}
	if (signal?.aborted) return { ok: false, reason: 'cancelled' };

	const challenge = await ask('/passkey/generate-authenticate-options', { method: 'GET' }, signal);
	if (challenge === undefined || !challenge.ok) return refusal(challenge, signal);

	const stopListening = cancelOnAbort(signal);
	let assertion: Awaited<ReturnType<typeof startAuthentication>>;
	try {
		assertion = await startAuthentication({
			optionsJSON: challenge.body as PublicKeyCredentialRequestOptionsJSON,
			useBrowserAutofill: autofill
		});
	} catch (error) {
		return { ok: false, reason: isCancellation(error) ? 'cancelled' : 'failed' };
	} finally {
		stopListening();
	}
	if (signal?.aborted) return { ok: false, reason: 'cancelled' };

	const verified = await ask(
		'/passkey/verify-authentication',
		{
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ response: assertion })
		},
		signal
	);
	if (verified === undefined || !verified.ok) return refusal(verified, signal);
	return { ok: true };
}

export interface RegisterOptions {
	/** What the person calls this passkey, such as "Work laptop". Shown in the list of passkeys and in the mail about it. */
	name?: string;
	signal?: AbortSignal;
}

/**
 * Adds a passkey on this device to the account of the signed-in person. The
 * server asks for a discoverable credential and for the person to be verified
 * at the device, so the browser may ask for a PIN or a fingerprint. Sending
 * the mail about the new passkey is the server's part and happens whoever
 * calls this.
 */
export async function registerPasskey(
	options: RegisterOptions = {}
): Promise<PasskeyResult<RegisterFailure>> {
	const { name, signal } = options;
	if (!passkeysSupported()) return { ok: false, reason: 'unsupported' };
	if (signal?.aborted) return { ok: false, reason: 'cancelled' };

	const challenge = await ask('/passkey/generate-register-options', { method: 'GET' }, signal);
	if (challenge === undefined || !challenge.ok) return registrationRefusal(challenge, signal);

	const stopListening = cancelOnAbort(signal);
	let attestation: Awaited<ReturnType<typeof startRegistration>>;
	try {
		attestation = await startRegistration({
			optionsJSON: challenge.body as PublicKeyCredentialCreationOptionsJSON
		});
	} catch (error) {
		if (isCancellation(error)) return { ok: false, reason: 'cancelled' };
		if (
			error instanceof WebAuthnError &&
			error.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED'
		) {
			return { ok: false, reason: 'already_registered' };
		}
		return { ok: false, reason: 'failed' };
	} finally {
		stopListening();
	}
	if (signal?.aborted) return { ok: false, reason: 'cancelled' };

	const verified = await ask(
		'/passkey/verify-registration',
		{
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			// The name goes here and not into the options: there it would become the
			// label the browser shows for the account when someone signs in.
			body: JSON.stringify({ response: attestation, name: name?.trim() || undefined })
		},
		signal
	);
	if (verified === undefined || !verified.ok) return registrationRefusal(verified, signal);
	return { ok: true };
}

function registrationRefusal(
	answer: Answer | undefined,
	signal: AbortSignal | undefined
): { ok: false; reason: RegisterFailure; retryAfterSeconds?: number } {
	if (answer?.status === 401) return { ok: false, reason: 'no_session' };
	if (answer?.status === 403 && codeOf(answer.body) === 'SESSION_NOT_FRESH') {
		return { ok: false, reason: 'no_session' };
	}
	return refusal(answer, signal);
}
