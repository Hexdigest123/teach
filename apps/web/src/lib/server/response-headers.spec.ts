import type { RequestEvent } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import {
	cacheControl,
	defaultReferrerPolicy,
	permissionsPolicy,
	privateCaching,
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

describe('the caching of what is for one person', () => {
	/** The answer of the hook for a request of a person, or of a visitor when `user` is null. */
	async function cached(options: {
		user: object | null;
		path?: string;
		routeId?: string | null;
		answer?: () => Response;
	}): Promise<Response> {
		const event = {
			url: new URL(`http://localhost${options.path ?? '/settings/profile'}`),
			route: { id: options.routeId ?? '/settings/profile' },
			locals: { user: options.user }
		} as unknown as RequestEvent;
		const answer = options.answer ?? (() => new Response('page'));
		return cacheControl({ event, resolve: () => Promise.resolve(answer()) });
	}
	const person = { id: 'u' };

	it('is private and not kept, for every answer to a signed-in person', async () => {
		for (const make of [
			() => new Response('page'),
			() => Response.json({ ok: true }),
			() => new Response(null, { status: 303, headers: { location: '/' } }),
			() => new Response('refused', { status: 403 }),
			() => new Response('missing', { status: 404 })
		]) {
			const response = await cached({ user: person, answer: make });
			expect(response.headers.get('cache-control')).toBe(privateCaching);
			expect(privateCaching).toBe('private, no-store');
		}
	});

	it('is the rule for the sign-in page and for Better Auth, for a visitor too', async () => {
		const page = await cached({ user: null, path: '/sign-in', routeId: '/sign-in' });
		expect(page.headers.get('cache-control')).toBe(privateCaching);
		const auth = await cached({
			user: null,
			path: '/api/auth/passkey/generate-authenticate-options',
			routeId: null
		});
		expect(auth.headers.get('cache-control')).toBe(privateCaching);
	});

	it('leaves the pages that a visitor sees alone', async () => {
		const response = await cached({ user: null, path: '/styleguide', routeId: '/styleguide' });
		expect(response.headers.has('cache-control')).toBe(false);
		const other = await cached({
			user: null,
			path: '/styleguide',
			routeId: '/styleguide',
			answer: () => new Response('x', { headers: { 'cache-control': 'public, max-age=60' } })
		});
		expect(other.headers.get('cache-control')).toBe('public, max-age=60');
	});

	it('keeps `no-store` where a page says it, and replaces anything that would let it be kept', async () => {
		const stays = await cached({
			user: person,
			answer: () => new Response('x', { headers: { 'cache-control': 'no-store' } })
		});
		expect(stays.headers.get('cache-control')).toBe('no-store');
		for (const weak of ['public, max-age=3600', 'max-age=0', 'private', 'no-cache']) {
			const response = await cached({
				user: person,
				answer: () => new Response('x', { headers: { 'cache-control': weak } })
			});
			expect(response.headers.get('cache-control'), weak).toBe(privateCaching);
		}
	});

	it('is set on a response whose headers are frozen', async () => {
		const response = await cached({
			user: person,
			answer: () => Response.redirect('http://localhost/sign-in', 303)
		});
		expect(response.status).toBe(303);
		expect(response.headers.get('cache-control')).toBe(privateCaching);
	});
});
