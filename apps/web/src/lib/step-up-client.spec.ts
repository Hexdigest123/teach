import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmWithCode, sendStepUpCode } from './step-up-client.ts';
import { isStepUpRequired, STEP_UP_MINUTES, STEP_UP_REQUIRED } from './step-up.ts';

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

afterEach(() => vi.unstubAllGlobals());

describe('asking for the code', () => {
	it('uses the request of the sign-in, for the address that was given', async () => {
		const sent = answers(json({ success: true }));
		expect(await sendStepUpCode('ada@example.org')).toEqual({ ok: true });
		expect(sent).toEqual([
			{
				url: '/api/auth/email-otp/send-verification-otp',
				method: 'POST',
				body: { email: 'ada@example.org', type: 'sign-in' }
			}
		]);
	});

	it('says when to come back after too many requests, and fails calmly otherwise', async () => {
		answers(json({}, 429, { 'x-retry-after': '900' }));
		expect(await sendStepUpCode('ada@example.org')).toEqual({
			ok: false,
			reason: 'rate_limited',
			retryAfterSeconds: 900
		});
		answers(json({}, 500));
		expect(await sendStepUpCode('ada@example.org')).toEqual({ ok: false, reason: 'failed' });
		answers(new Error('offline'));
		expect(await sendStepUpCode('ada@example.org')).toEqual({ ok: false, reason: 'failed' });
	});
});

describe('confirming with the code', () => {
	it('sends the code to the step-up endpoint and nothing else', async () => {
		const sent = answers(json({ ok: true }));
		expect(await confirmWithCode('123456')).toEqual({ ok: true });
		expect(sent).toEqual([{ url: '/step-up/code', method: 'POST', body: { code: '123456' } }]);
	});

	it.each([
		['a wrong code', json({ code: 'wrong_code' }, 400), { reason: 'wrong_code' }],
		['a code that is not six digits', json({ code: 'bad_format' }, 400), { reason: 'bad_format' }],
		['a used up code', json({ code: 'too_many_attempts' }, 403), { reason: 'too_many_attempts' }],
		[
			'someone who is no longer signed in',
			json({ message: 'Sign in' }, 401),
			{ reason: 'session_ended' }
		],
		[
			'too many tries',
			json({ code: 'rate_limited' }, 429, { 'retry-after': '900' }),
			{ reason: 'rate_limited', retryAfterSeconds: 900 }
		],
		['a server error', json({}, 500), { reason: 'failed' }],
		['an answer that is not understood', json({ code: 'new_reason' }, 400), { reason: 'failed' }]
	])('tells %s', async (_, reply, expected) => {
		answers(reply);
		expect(await confirmWithCode('123456')).toEqual({ ok: false, ...expected });
	});

	it('fails calmly when there is no answer', async () => {
		answers(new Error('offline'));
		expect(await confirmWithCode('123456')).toEqual({ ok: false, reason: 'failed' });
	});
});

describe('the answer that asks for a step-up', () => {
	it('is recognised by its code, and by nothing else', () => {
		expect(STEP_UP_MINUTES).toBe(10);
		expect(isStepUpRequired({ message: 'Confirm', code: STEP_UP_REQUIRED })).toBe(true);
		expect(isStepUpRequired({ message: 'Confirm', code: 'something_else' })).toBe(false);
		for (const other of [null, undefined, 'step_up_required', 403, {}, new Error('x')]) {
			expect(isStepUpRequired(other)).toBe(false);
		}
	});
});
