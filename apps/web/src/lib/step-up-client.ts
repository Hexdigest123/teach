import { codeOf, postJson, postSiteJson } from './auth-api.ts';

// The email code of the step-up check, as the confirmation dialog uses it.
// Browser-only. The passkey half is `confirmWithPasskey` in passkey-client.ts.

export type SendCodeResult =
	{ ok: true } | { ok: false; reason: 'rate_limited' | 'failed'; retryAfterSeconds?: number };

/**
 * Asks for a code for the address of the signed-in person. It is the request of
 * the sign-in page, with its limits: three codes for an address in fifteen
 * minutes, ten for a network in an hour.
 */
export async function sendStepUpCode(email: string): Promise<SendCodeResult> {
	const answer = await postJson('/email-otp/send-verification-otp', { email, type: 'sign-in' });
	if (answer?.ok) return { ok: true };
	if (answer?.status === 429) {
		return { ok: false, reason: 'rate_limited', retryAfterSeconds: answer.retryAfterSeconds };
	}
	return { ok: false, reason: 'failed' };
}

export type ConfirmCodeResult =
	| { ok: true }
	| {
			ok: false;
			/**
			 * `wrong_code`: not the code, or no longer valid; the server does not tell the two apart.
			 * `too_many_attempts`: the code is used up. `session_ended`: nobody is signed in any more.
			 */
			reason:
				| 'wrong_code'
				| 'too_many_attempts'
				| 'bad_format'
				| 'rate_limited'
				| 'session_ended'
				| 'failed';
			retryAfterSeconds?: number;
	  };

/** Confirms with the code that was mailed. The session stays as it is. */
export async function confirmWithCode(code: string): Promise<ConfirmCodeResult> {
	const answer = await postSiteJson('/step-up/code', { code });
	if (answer?.ok) return { ok: true };
	if (answer?.status === 401) return { ok: false, reason: 'session_ended' };
	if (answer?.status === 429) {
		return { ok: false, reason: 'rate_limited', retryAfterSeconds: answer.retryAfterSeconds };
	}
	const reason = codeOf(answer?.body);
	if (answer?.status === 403 && reason === 'too_many_attempts') {
		return { ok: false, reason: 'too_many_attempts' };
	}
	if (answer?.status === 400 && (reason === 'wrong_code' || reason === 'bad_format')) {
		return { ok: false, reason };
	}
	return { ok: false, reason: 'failed' };
}
