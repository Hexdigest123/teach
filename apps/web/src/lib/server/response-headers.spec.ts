import type { RequestEvent } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import {
	defaultReferrerPolicy,
	permissionsPolicy,
	securityHeaders,
	withHeaders
} from './response-headers.ts';

/** What the hook adds to the response that `answer` makes. */
async function through(answer: () => Response): Promise<Response> {
	const event = { url: new URL('http://localhost/x'), locals: {} } as unknown as RequestEvent;
	return securityHeaders({ event, resolve: () => Promise.resolve(answer()) });
}

describe('the security headers', () => {
	it('are on every response: no sniffing, no framing, and a policy for what the browser may do', async () => {
		const response = await through(() => new Response('page', { status: 200 }));
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get('x-frame-options')).toBe('DENY');
		expect(response.headers.get('permissions-policy')).toBe(permissionsPolicy);
		expect(response.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
		// And what was there is not lost.
		expect(await response.text()).toBe('page');
	});

	it('are on a refusal, a redirect and an error as well, and leave status and body as they were', async () => {
		for (const status of [201, 303, 400, 403, 404, 500]) {
			const response = await through(
				() =>
					new Response(status === 303 ? null : 'body', {
						status,
						headers: { 'content-type': 'text/plain', location: '/x' }
					})
			);
			expect(response.status, String(status)).toBe(status);
			expect(response.headers.get('x-content-type-options')).toBe('nosniff');
			expect(response.headers.get('content-type')).toBe('text/plain');
		}
	});

	it('are set on a response whose headers are frozen, such as a redirect made by Response.redirect', async () => {
		const frozen = Response.redirect('http://localhost/sign-in', 303);
		expect(() => frozen.headers.set('x-probe', '1')).toThrow();
		const response = await through(() => frozen);
		expect(response.status).toBe(303);
		expect(response.headers.get('location')).toBe('http://localhost/sign-in');
		expect(response.headers.get('x-frame-options')).toBe('DENY');
	});

	it('replace what a page set for itself, but not a stricter policy for referrers', async () => {
		const response = await through(
			() =>
				new Response('x', {
					headers: {
						'x-frame-options': 'SAMEORIGIN',
						'x-content-type-options': 'nonsense',
						'referrer-policy': 'same-origin'
					}
				})
		);
		expect(response.headers.get('x-frame-options')).toBe('DENY');
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get('referrer-policy')).toBe('same-origin');
	});

	it('keep the cookies of the response, each as its own line', async () => {
		const answered = new Response('x');
		answered.headers.append('set-cookie', 'a=1; Path=/');
		answered.headers.append('set-cookie', 'b=2; Path=/');
		const response = await through(() => answered);
		expect(response.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
	});

	it('copy headers only where the response says nothing yet', () => {
		const response = withHeaders(
			new Response('x', { headers: { 'x-a': 'kept' } }),
			{ 'x-b': '1' },
			{
				'x-a': 'default',
				'x-c': 'default'
			}
		);
		expect(response.headers.get('x-a')).toBe('kept');
		expect(response.headers.get('x-b')).toBe('1');
		expect(response.headers.get('x-c')).toBe('default');
	});
});

describe('the policy for what a browser may do', () => {
	const directives = new Map(
		permissionsPolicy.split(', ').map((part) => {
			const [name = '', value = ''] = part.split('=');
			return [name, value];
		})
	);

	it('lets the site make and use passkeys, for itself and for nobody else', () => {
		expect(directives.get('publickey-credentials-get')).toBe('(self)');
		expect(directives.get('publickey-credentials-create')).toBe('(self)');
	});

	it('gives the camera, the microphone and the position to nobody, for now', () => {
		for (const name of ['camera', 'microphone', 'geolocation']) {
			expect(directives.get(name), name).toBe('()');
		}
	});

	it('says what to do about referrers when a page does not', () => {
		expect(defaultReferrerPolicy).toBe('strict-origin-when-cross-origin');
	});
});
