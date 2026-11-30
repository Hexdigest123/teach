import {
	WebAuthnError,
	browserSupportsWebAuthn,
	browserSupportsWebAuthnAutofill,
	startAuthentication,
	startRegistration
} from '@simplewebauthn/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	authenticateWithPasskey,
	conditionalMediationSupported,
	confirmWithPasskey,
	passkeysSupported,
	registerPasskey
} from './passkey-client.ts';
import { createBrowserFetch } from './server/auth/browser-fetch.ts';
import {
	callHandler,
	createPerson,
	createTestAuth,
	jsonOf,
	type TestAuth
} from './server/auth/testing.ts';
import { createVirtualAuthenticator } from './server/auth/virtual-authenticator.ts';

// The browser's part is replaced: the ceremonies are made by a virtual
// authenticator and the errors by hand. The error classes and the abort service stay real.
vi.mock('@simplewebauthn/browser', async (importOriginal) => {
	const original = await importOriginal<typeof import('@simplewebauthn/browser')>();
	return {
		...original,
		browserSupportsWebAuthn: vi.fn(() => true),
		browserSupportsWebAuthnAutofill: vi.fn(() => Promise.resolve(true)),
		startAuthentication: vi.fn(),
		startRegistration: vi.fn()
	};
});

const supports = vi.mocked(browserSupportsWebAuthn);
const supportsAutofill = vi.mocked(browserSupportsWebAuthnAutofill);
const authenticate = vi.mocked(startAuthentication);
const register = vi.mocked(startRegistration);

function dismissal(): WebAuthnError {
	// What the browser throws when the person closes its dialog, as the library passes it on.
	const cause = Object.assign(new Error('The operation was not allowed'), {
		name: 'NotAllowedError'
	});
	return new WebAuthnError({
		message: cause.message,
		code: 'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY',
		cause
	});
}

function webAuthnError(code: WebAuthnError['code']): WebAuthnError {
	return new WebAuthnError({ message: code, code, cause: new Error(code) });
}

interface Sent {
	url: string;
	method: string;
	body: unknown;
}

/** Replaces fetch: each call takes the next answer, and what was sent is recorded. */
function answers(...replies: (Response | Error)[]): Sent[] {
	const sent: Sent[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn((url: string, init: RequestInit) => {
			sent.push({
				url,
				method: init.method ?? 'GET',
				body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined
			});
			const reply = replies.shift();
			if (reply === undefined) return Promise.reject(new Error('No answer was prepared'));
			return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
		})
	);
	return sent;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
	Response.json(body, { status, headers });

const registerOptions = { challenge: 'c', rp: { id: 'localhost', name: 'teach' } };
const authenticateOptions = { challenge: 'c', rpId: 'localhost' };
const credential = { id: 'x', rawId: 'x', type: 'public-key', clientExtensionResults: {} };

beforeEach(() => {
	supports.mockReturnValue(true);
	supportsAutofill.mockResolvedValue(true);
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

describe('what the browser can do', () => {
	it('says whether passkeys and the autofill for them are available', async () => {
		expect(passkeysSupported()).toBe(true);
		expect(await conditionalMediationSupported()).toBe(true);

		supports.mockReturnValue(false);
		supportsAutofill.mockResolvedValue(false);
		expect(passkeysSupported()).toBe(false);
		expect(await conditionalMediationSupported()).toBe(false);
	});

	it('treats a browser that fails to say as one without the autofill', async () => {
		supportsAutofill.mockRejectedValue(new Error('no'));
		expect(await conditionalMediationSupported()).toBe(false);
	});

	it('reports unsupported without asking the server', async () => {
		const sent = answers();
		supports.mockReturnValue(false);
		expect(await authenticateWithPasskey()).toEqual({ ok: false, reason: 'unsupported' });
		expect(await registerPasskey()).toEqual({ ok: false, reason: 'unsupported' });
		expect(sent).toEqual([]);
	});

	it('reports unsupported for the autofill where only the button works', async () => {
		const sent = answers();
		supportsAutofill.mockResolvedValue(false);
		expect(await authenticateWithPasskey({ autofill: true })).toEqual({
			ok: false,
			reason: 'unsupported'
		});
		expect(sent).toEqual([]);
	});
});

describe('signing in with a passkey', () => {
	it('fetches the options, answers them and succeeds when the server accepts', async () => {
		const sent = answers(json(authenticateOptions), json({ session: {}, user: {} }));
		authenticate.mockResolvedValue(credential as never);

		expect(await authenticateWithPasskey()).toEqual({ ok: true });

		expect(authenticate).toHaveBeenCalledWith({
			optionsJSON: authenticateOptions,
			useBrowserAutofill: false
		});
		expect(sent).toEqual([
			{ url: '/api/auth/passkey/generate-authenticate-options', method: 'GET', body: undefined },
			{
				url: '/api/auth/passkey/verify-authentication',
				method: 'POST',
				body: { response: credential }
			}
		]);
	});

	it('asks the browser for the autofill when told to', async () => {
		answers(json(authenticateOptions), json({}));
		authenticate.mockResolvedValue(credential as never);
		await authenticateWithPasskey({ autofill: true });
		expect(authenticate).toHaveBeenCalledWith(
			expect.objectContaining({ useBrowserAutofill: true })
		);
	});

	it('is cancelled, and says nothing more, when the person closes the dialog', async () => {
		const sent = answers(json(authenticateOptions));
		authenticate.mockRejectedValue(dismissal());
		expect(await authenticateWithPasskey()).toEqual({ ok: false, reason: 'cancelled' });
		expect(sent).toHaveLength(1);
	});

	it('is cancelled when another ceremony takes over', async () => {
		answers(json(authenticateOptions));
		authenticate.mockRejectedValue(webAuthnError('ERROR_CEREMONY_ABORTED'));
		expect(await authenticateWithPasskey({ autofill: true })).toEqual({
			ok: false,
			reason: 'cancelled'
		});
	});

	it('is cancelled before anything happens when the signal is already aborted', async () => {
		const sent = answers();
		expect(await authenticateWithPasskey({ signal: AbortSignal.abort() })).toEqual({
			ok: false,
			reason: 'cancelled'
		});
		expect(sent).toEqual([]);
	});

	it('is cancelled when the signal is aborted while the person is choosing', async () => {
		answers(json(authenticateOptions));
		const controller = new AbortController();
		authenticate.mockImplementation(() => {
			controller.abort();
			return Promise.resolve(credential as never);
		});
		expect(await authenticateWithPasskey({ signal: controller.signal })).toEqual({
			ok: false,
			reason: 'cancelled'
		});
	});

	it('fails for any other error of the browser', async () => {
		answers(json(authenticateOptions));
		authenticate.mockRejectedValue(webAuthnError('ERROR_AUTHENTICATOR_GENERAL_ERROR'));
		expect(await authenticateWithPasskey()).toEqual({ ok: false, reason: 'failed' });
	});

	it('fails when the server cannot be reached', async () => {
		answers(new TypeError('Failed to fetch'));
		expect(await authenticateWithPasskey()).toEqual({ ok: false, reason: 'failed' });
		expect(authenticate).not.toHaveBeenCalled();
	});

	it('fails when the server does not know the passkey', async () => {
		answers(
			json(authenticateOptions),
			json({ code: 'PASSKEY_NOT_FOUND', message: 'Passkey not found' }, 401)
		);
		authenticate.mockResolvedValue(credential as never);
		expect(await authenticateWithPasskey()).toEqual({ ok: false, reason: 'failed' });
	});

	it('says when to try again after a rate limit, from either request', async () => {
		answers(json({ message: 'Too many requests' }, 429, { 'x-retry-after': '42' }));
		expect(await authenticateWithPasskey()).toEqual({
			ok: false,
			reason: 'rate_limited',
			retryAfterSeconds: 42
		});

		answers(json(authenticateOptions), json({}, 429));
		authenticate.mockResolvedValue(credential as never);
		expect(await authenticateWithPasskey()).toEqual({
			ok: false,
			reason: 'rate_limited',
			retryAfterSeconds: undefined
		});
	});

	it('ignores a Retry-After that is not a number of seconds', async () => {
		answers(json({}, 429, { 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' }));
		expect(await authenticateWithPasskey()).toMatchObject({
			reason: 'rate_limited',
			retryAfterSeconds: undefined
		});
	});
});

describe('adding a passkey', () => {
	it('fetches the options, answers them and sends the name with the answer, not with the options', async () => {
		const sent = answers(json(registerOptions), json({ id: 'p' }));
		register.mockResolvedValue(credential as never);

		expect(await registerPasskey({ name: '  Work laptop ' })).toEqual({ ok: true });

		expect(sent).toEqual([
			{ url: '/api/auth/passkey/generate-register-options', method: 'GET', body: undefined },
			{
				url: '/api/auth/passkey/verify-registration',
				method: 'POST',
				body: { response: credential, name: 'Work laptop' }
			}
		]);
	});

	it('sends no name when there is none', async () => {
		const sent = answers(json(registerOptions), json({ id: 'p' }));
		register.mockResolvedValue(credential as never);
		await registerPasskey({ name: '   ' });
		expect(sent[1]?.body).toEqual({ response: credential });
	});

	it('reports no session when nobody is signed in', async () => {
		answers(json({ code: 'SESSION_REQUIRED', message: 'x' }, 401));
		expect(await registerPasskey()).toEqual({ ok: false, reason: 'no_session' });
		expect(register).not.toHaveBeenCalled();
	});

	it('reports no session when the sign-in is too old to add a passkey', async () => {
		answers(json({ code: 'SESSION_NOT_FRESH', message: 'x' }, 403));
		expect(await registerPasskey()).toEqual({ ok: false, reason: 'no_session' });
	});

	it('does not take every refusal for a lost session', async () => {
		answers(json({ code: 'INVALID_ORIGIN', message: 'x' }, 403));
		expect(await registerPasskey()).toEqual({ ok: false, reason: 'failed' });
	});

	it('says when a passkey for this device exists already', async () => {
		answers(json(registerOptions));
		register.mockRejectedValue(webAuthnError('ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED'));
		expect(await registerPasskey()).toEqual({ ok: false, reason: 'already_registered' });
	});

	it('is cancelled when the person closes the dialog', async () => {
		const sent = answers(json(registerOptions));
		register.mockRejectedValue(dismissal());
		expect(await registerPasskey()).toEqual({ ok: false, reason: 'cancelled' });
		expect(sent).toHaveLength(1);
	});

	it('fails when the server refuses the answer, and says when to retry after a rate limit', async () => {
		answers(json(registerOptions), json({ code: 'FAILED_TO_VERIFY_REGISTRATION' }, 400));
		register.mockResolvedValue(credential as never);
		expect(await registerPasskey()).toEqual({ ok: false, reason: 'failed' });

		answers(json({}, 429, { 'x-retry-after': '900' }));
		expect(await registerPasskey()).toEqual({
			ok: false,
			reason: 'rate_limited',
			retryAfterSeconds: 900
		});
	});
});

describe('confirming with a passkey', () => {
	it('fetches the challenge from the step-up endpoint, answers it and succeeds when the server accepts', async () => {
		const sent = answers(json(authenticateOptions), json({ ok: true }));
		authenticate.mockResolvedValue(credential as never);
		expect(await confirmWithPasskey()).toEqual({ ok: true });
		expect(sent).toEqual([
			{ url: '/step-up/passkey/options', method: 'POST', body: {} },
			{ url: '/step-up/passkey/verify', method: 'POST', body: { response: credential } }
		]);
		// A confirmation asks for the passkeys of the account, not for any passkey.
		expect(authenticate).toHaveBeenCalledWith({ optionsJSON: authenticateOptions });
	});

	it('reports unsupported without asking the server', async () => {
		const sent = answers();
		supports.mockReturnValue(false);
		expect(await confirmWithPasskey()).toEqual({ ok: false, reason: 'unsupported' });
		expect(sent).toEqual([]);
	});

	it('reports a closed dialog as cancelled, and sends nothing more', async () => {
		const sent = answers(json(authenticateOptions));
		authenticate.mockRejectedValue(dismissal());
		expect(await confirmWithPasskey()).toEqual({ ok: false, reason: 'cancelled' });
		expect(sent).toHaveLength(1);
	});

	it('reports a failure of the browser', async () => {
		answers(json(authenticateOptions));
		authenticate.mockRejectedValue(webAuthnError('ERROR_AUTHENTICATOR_GENERAL_ERROR'));
		expect(await confirmWithPasskey()).toEqual({ ok: false, reason: 'failed' });
	});

	it('stops when the signal is aborted before it starts', async () => {
		const sent = answers();
		const controller = new AbortController();
		controller.abort();
		expect(await confirmWithPasskey({ signal: controller.signal })).toEqual({
			ok: false,
			reason: 'cancelled'
		});
		expect(sent).toEqual([]);
	});

	it.each([
		['an account without a passkey', json({ code: 'no_passkey' }, 409), 'no_passkey'],
		['an answer that does not verify', json({ code: 'passkey_not_accepted' }, 400), 'not_accepted'],
		['a challenge that is gone', json({ code: 'challenge_expired' }, 400), 'not_accepted'],
		['someone who is no longer signed in', json({ message: 'Sign in' }, 401), 'session_ended'],
		['a server error', json({}, 500), 'failed']
	])('tells %s when the challenge is asked for', async (_, reply, reason) => {
		answers(reply);
		expect(await confirmWithPasskey()).toEqual({ ok: false, reason });
	});

	it('tells that the answer was not accepted, and how long to wait after too many tries', async () => {
		answers(json(authenticateOptions), json({ code: 'passkey_not_accepted' }, 400));
		authenticate.mockResolvedValue(credential as never);
		expect(await confirmWithPasskey()).toEqual({ ok: false, reason: 'not_accepted' });

		answers(json({ code: 'rate_limited' }, 429, { 'retry-after': '900' }));
		expect(await confirmWithPasskey()).toEqual({
			ok: false,
			reason: 'rate_limited',
			retryAfterSeconds: 900
		});
	});
});

// The same calls against the real handler of Better Auth, with a virtual
// authenticator in place of the browser. This is what the requests have to be
// for the server to take them; the browser test of the sign-in page covers the rest.
describe('against the server', () => {
	let t: TestAuth;
	let browser: ReturnType<typeof createBrowserFetch>;

	beforeEach(async () => {
		t = await createTestAuth();
		browser = createBrowserFetch(t);
		vi.stubGlobal('fetch', browser.fetch);
	});
	afterEach(() => t.cleanup());

	it('adds a passkey for the signed-in person and signs in with it', async () => {
		const person = await createPerson(t);
		browser.useCookieHeader(person.cookie);
		const authenticator = createVirtualAuthenticator(t.origin);
		register.mockImplementation(({ optionsJSON }) =>
			Promise.resolve(authenticator.register(optionsJSON as never) as never)
		);
		authenticate.mockImplementation(({ optionsJSON }) =>
			Promise.resolve(authenticator.authenticate(optionsJSON as never) as never)
		);

		expect(await registerPasskey({ name: 'Work laptop' })).toEqual({ ok: true });
		const { rows } = await t.database.pool.query<{ name: string }>(
			'select name from passkey where user_id = $1',
			[person.id]
		);
		expect(rows).toEqual([{ name: 'Work laptop' }]);

		// A new browser: no cookies of the old session.
		browser.cookies.clear();
		expect(await authenticateWithPasskey()).toEqual({ ok: true });
		// The browser does not ask for its session; the server looks it up from the cookie.
		const cookie = [...browser.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
		const session = await jsonOf(await callHandler(t, '/get-session', { cookie }));
		expect(session).toMatchObject({ user: { id: person.id, email: person.email } });
	});

	it('reports no session for someone who is not signed in', async () => {
		expect(await registerPasskey()).toEqual({ ok: false, reason: 'no_session' });
	});

	it('fails for a passkey the server never saw', async () => {
		const stranger = createVirtualAuthenticator(t.origin);
		authenticate.mockImplementation(({ optionsJSON }) =>
			Promise.resolve(stranger.authenticate(optionsJSON as never) as never)
		);
		expect(await authenticateWithPasskey()).toEqual({ ok: false, reason: 'failed' });
	});
});
