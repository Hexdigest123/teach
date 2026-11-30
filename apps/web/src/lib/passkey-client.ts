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
import { ask, codeOf, postJson, postSiteJson, type Answer } from './auth-api.ts';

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

	const verified = await postJson(
		'/passkey/verify-authentication',
		{ response: assertion },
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

	// The name goes with the answer and not into the options: there it would become
	// the label the browser shows for the account when someone signs in.
	const verified = await postJson(
		'/passkey/verify-registration',
		{ response: attestation, name: name?.trim() || undefined },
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

/** Why a passkey did not confirm that it is the person. */
export type ConfirmFailure =
	| AuthenticateFailure
	/** The account has no passkey to ask for. */
	| 'no_passkey'
	/** The answer did not verify: not a passkey of this account, or the challenge is gone. */
	| 'not_accepted'
	/** Nobody is signed in any more. */
	| 'session_ended';

/**
 * Confirms with a passkey of the signed-in person that it is them, for a
 * sensitive action (the step-up check of the server). The server asks only for
 * the passkeys of this account, and the session stays as it is: nothing is
 * signed in again and no cookie changes. Never throws.
 */
export async function confirmWithPasskey(
	options: { signal?: AbortSignal } = {}
): Promise<PasskeyResult<ConfirmFailure>> {
	const { signal } = options;
	if (!passkeysSupported()) return { ok: false, reason: 'unsupported' };
	if (signal?.aborted) return { ok: false, reason: 'cancelled' };

	const challenge = await postSiteJson('/step-up/passkey/options', {}, signal);
	if (challenge === undefined || !challenge.ok) return confirmationRefusal(challenge, signal);

	const stopListening = cancelOnAbort(signal);
	let assertion: Awaited<ReturnType<typeof startAuthentication>>;
	try {
		assertion = await startAuthentication({
			optionsJSON: challenge.body as PublicKeyCredentialRequestOptionsJSON
		});
	} catch (error) {
		return { ok: false, reason: isCancellation(error) ? 'cancelled' : 'failed' };
	} finally {
		stopListening();
	}
	if (signal?.aborted) return { ok: false, reason: 'cancelled' };

	const verified = await postSiteJson('/step-up/passkey/verify', { response: assertion }, signal);
	if (verified === undefined || !verified.ok) return confirmationRefusal(verified, signal);
	return { ok: true };
}

function confirmationRefusal(
	answer: Answer | undefined,
	signal: AbortSignal | undefined
): { ok: false; reason: ConfirmFailure; retryAfterSeconds?: number } {
	const code = codeOf(answer?.body);
	if (answer?.status === 401) return { ok: false, reason: 'session_ended' };
	if (answer?.status === 409 && code === 'no_passkey') return { ok: false, reason: 'no_passkey' };
	if (answer?.status === 400 && (code === 'passkey_not_accepted' || code === 'challenge_expired')) {
		return { ok: false, reason: 'not_accepted' };
	}
	return refusal(answer, signal);
}
