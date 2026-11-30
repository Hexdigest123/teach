import { codeOf, postJson, type Answer } from '#lib/auth-api.ts';

// The two calls of the email code, as the sign-in page makes them. Browser-only.

export type RequestCodeResult =
	| { ok: true }
	| {
			ok: false;
			/** `invalid_email`: the server does not take the text as an address. */
			reason: 'invalid_email' | 'rate_limited' | 'failed';
			retryAfterSeconds?: number;
	  };

/**
 * Asks for a code for this address. The answer is the same for an address that
 * has an account and for one that has none, and that is the point: do not
 * make it say more.
 */
export async function requestCode(email: string): Promise<RequestCodeResult> {
	const answer = await postJson('/email-otp/send-verification-otp', { email, type: 'sign-in' });
	if (answer?.ok) return { ok: true };
	if (answer?.status === 429) {
		return { ok: false, reason: 'rate_limited', retryAfterSeconds: answer.retryAfterSeconds };
	}
	if (answer?.status === 400 && codeOf(answer.body) === 'INVALID_EMAIL') {
		return { ok: false, reason: 'invalid_email' };
	}
	return { ok: false, reason: 'failed' };
}

export type CodeSignInResult =
	| { ok: true }
	| {
			ok: false;
			/**
			 * `wrong_code`: not the code, or no longer valid. The server does not tell the two apart.
			 * `too_many_attempts`: the code is used up.
			 */
			reason: 'wrong_code' | 'too_many_attempts' | 'rate_limited' | 'failed';
			retryAfterSeconds?: number;
	  };

function refusal(answer: Answer | undefined): Extract<CodeSignInResult, { ok: false }> {
	const code = codeOf(answer?.body);
	if (answer?.status === 429) {
		return { ok: false, reason: 'rate_limited', retryAfterSeconds: answer.retryAfterSeconds };
	}
	if (answer?.status === 400 && (code === 'INVALID_OTP' || code === 'OTP_EXPIRED')) {
		return { ok: false, reason: 'wrong_code' };
	}
	if (answer?.status === 403 && code === 'TOO_MANY_ATTEMPTS') {
		return { ok: false, reason: 'too_many_attempts' };
	}
	return { ok: false, reason: 'failed' };
}

/** Signs in with the code. On success the session cookie is set. */
export async function signInWithCode(email: string, code: string): Promise<CodeSignInResult> {
	const answer = await postJson('/sign-in/email-otp', { email, otp: code });
	return answer?.ok ? { ok: true } : refusal(answer);
}
