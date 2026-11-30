import { isHttpError, isRedirect, type RequestEvent } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Access } from './access.ts';
import { createAuthentication } from './authentication.ts';
import { requireAdmin } from './guard.ts';
import {
	createPerson,
	createTestAuth,
	requestCode,
	uniqueEmail,
	uniqueIp,
	type TestAuth
} from './testing.ts';

interface EventOptions {
	path: string;
	routeId: string | null;
	method?: string;
	cookie?: string;
	headers?: Record<string, string>;
	body?: unknown;
	address?: string;
	isDataRequest?: boolean;
}

/** The parts of a SvelteKit request event that the hook reads. */
function eventFor(t: TestAuth, options: EventOptions): RequestEvent {
	const headers = new Headers(options.headers);
	if (options.cookie !== undefined) headers.set('cookie', options.cookie);
	if (options.body !== undefined) headers.set('content-type', 'application/json');
	headers.set('origin', t.origin);
	const request = new Request(`${t.origin}${options.path}`, {
		method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
		headers,
		body: options.body === undefined ? undefined : JSON.stringify(options.body)
	});
	return {
		request,
		url: new URL(request.url),
		route: { id: options.routeId },
		locals: { theme: 'system', user: null, session: null },
		isDataRequest: options.isDataRequest ?? false,
		getClientAddress: () => options.address ?? uniqueIp()
	} as unknown as RequestEvent;
}

describe('the authentication hook', () => {
	let t: TestAuth;
	const resolved = new Response('page');
	const resolve = vi.fn(() => Promise.resolve(resolved));

	const access = (routeId: string): Access => {
		if (routeId === '/admin-only') return 'admin';
		if (routeId === '/open') return 'public';
		return routeId === '/' ? 'public' : 'user';
	};
	let handle: ReturnType<typeof createAuthentication>;

	beforeAll(async () => {
		t = await createTestAuth();
		handle = createAuthentication(() => t, access);
	});
	afterAll(() => t.cleanup());

	async function run(event: RequestEvent): Promise<unknown> {
		resolve.mockClear();
		try {
			return await handle({ event, resolve });
		} catch (thrown) {
			return thrown;
		}
	}

	describe('for a route that is public', () => {
		it('lets anyone in and sets no user', async () => {
			const event = eventFor(t, { path: '/open', routeId: '/open' });
			expect(await run(event)).toBe(resolved);
			expect(event.locals.user).toBeNull();
			expect(event.locals.session).toBeNull();
		});

		it('sets the user when a person is signed in', async () => {
			const person = await createPerson(t, { name: 'Ada Lovelace' });
			const event = eventFor(t, { path: '/open', routeId: '/open', cookie: person.cookie });
			expect(await run(event)).toBe(resolved);
			expect(event.locals.user).toEqual({
				id: person.id,
				email: person.email,
				name: 'Ada Lovelace',
				role: 'member',
				locale: 'de',
				timeZone: 'UTC'
			});
			expect(event.locals.session?.expiresAt).toBeInstanceOf(Date);
		});

		it('does not hand more than the listed fields to the page', async () => {
			const person = await createPerson(t);
			const event = eventFor(t, { path: '/open', routeId: '/open', cookie: person.cookie });
			await run(event);
			expect(Object.keys(event.locals.user ?? {}).sort()).toEqual([
				'email',
				'id',
				'locale',
				'name',
				'role',
				'timeZone'
			]);
		});
	});

	describe('for a route that needs a person', () => {
		it('redirects someone who is not signed in to the sign-in page, remembering where they were going', async () => {
			const thrown = await run(eventFor(t, { path: '/courses?tab=skills', routeId: '/courses' }));
			expect(isRedirect(thrown) && thrown.status).toBe(303);
			expect(isRedirect(thrown) && thrown.location).toBe(
				'/sign-in?redirectTo=%2Fcourses%3Ftab%3Dskills'
			);
			expect(resolve).not.toHaveBeenCalled();
		});

		it('redirects a cookie that no session stands behind', async () => {
			const thrown = await run(
				eventFor(t, {
					path: '/courses',
					routeId: '/courses',
					cookie: 'better-auth.session_token=forged.signature'
				})
			);
			expect(isRedirect(thrown)).toBe(true);
		});

		it('closes a route that nobody decided on, a +server endpoint among them', async () => {
			const thrown = await run(
				eventFor(t, { path: '/api/export', routeId: '/api/export', method: 'POST', body: {} })
			);
			expect(isRedirect(thrown) && thrown.location).toBe('/sign-in');
			expect(resolve).not.toHaveBeenCalled();
		});

		it('answers 401 to a fetch that wants JSON', async () => {
			const thrown = await run(
				eventFor(t, {
					path: '/api/export',
					routeId: '/api/export',
					headers: { accept: 'application/json' }
				})
			);
			expect(isHttpError(thrown) && thrown.status).toBe(401);
		});

		it('lets a signed-in person in', async () => {
			const person = await createPerson(t);
			const event = eventFor(t, { path: '/courses', routeId: '/courses', cookie: person.cookie });
			expect(await run(event)).toBe(resolved);
			expect(event.locals.user?.id).toBe(person.id);
		});

		it('signs a person out when the keys of Better Auth in Redis are gone', async () => {
			const person = await createPerson(t);
			const keys = await t.redis.keys(`${t.keyPrefix}*`);
			await t.redis.del(...keys);
			const thrown = await run(
				eventFor(t, { path: '/courses', routeId: '/courses', cookie: person.cookie })
			);
			expect(isRedirect(thrown)).toBe(true);
		});
	});

	describe('for a route that needs an admin', () => {
		it('lets an admin in', async () => {
			const admin = await createPerson(t, { role: 'admin' });
			const event = eventFor(t, {
				path: '/admin-only',
				routeId: '/admin-only',
				cookie: admin.cookie
			});
			expect(await run(event)).toBe(resolved);
			expect(requireAdmin(event).role).toBe('admin');
		});

		it('refuses a member with 403', async () => {
			const person = await createPerson(t);
			const thrown = await run(
				eventFor(t, { path: '/admin-only', routeId: '/admin-only', cookie: person.cookie })
			);
			expect(isHttpError(thrown) && thrown.status).toBe(403);
			expect(resolve).not.toHaveBeenCalled();
		});

		it('sends someone who is not signed in to sign in', async () => {
			const thrown = await run(eventFor(t, { path: '/admin-only', routeId: '/admin-only' }));
			expect(isRedirect(thrown)).toBe(true);
		});
	});

	it('passes a request that matched no route on, for the 404 page', async () => {
		const event = eventFor(t, { path: '/no/such/page', routeId: null });
		expect(await run(event)).toBe(resolved);
	});

	describe('for /api/auth', () => {
		it('answers a path that Better Auth offers, without loading a user or resolving a page', async () => {
			const person = await createPerson(t);
			const event = eventFor(t, {
				path: '/api/auth/passkey/generate-register-options',
				routeId: null,
				cookie: person.cookie
			});
			const response = (await run(event)) as Response;
			expect(response.status).toBe(200);
			expect(((await response.json()) as { user: { name: string } }).user.name).toBe(person.email);
			expect(resolve).not.toHaveBeenCalled();
		});

		it('answers 404 for a path that the browser does not call, session or not', async () => {
			const person = await createPerson(t);
			for (const path of ['/api/auth/get-session', '/api/auth/list-sessions']) {
				const response = (await run(
					eventFor(t, { path, routeId: null, cookie: person.cookie })
				)) as Response;
				expect(response.status, path).toBe(404);
			}
		});

		it('answers 404 for a path that is not on the list', async () => {
			const response = (await run(
				eventFor(t, { path: '/api/auth/sign-up/email', routeId: null, body: {} })
			)) as Response;
			expect(response.status).toBe(404);
		});

		it('takes the address of the client from the connection and not from the request', async () => {
			const ip = uniqueIp();
			let last: Response | undefined;
			for (let i = 0; i < 11; i++) {
				const claimed = uniqueIp();
				last = (await run(
					eventFor(t, {
						path: '/api/auth/email-otp/send-verification-otp',
						routeId: null,
						body: { email: uniqueEmail(), type: 'sign-in' },
						address: ip,
						headers: { 'x-forwarded-for': claimed, 'x-teach-client-ip': claimed }
					})
				)) as Response;
			}
			expect(last?.status).toBe(429);
		});

		it('gives a person who accepted an invitation a session they can use on the next request', async () => {
			// The accept endpoint is called by server code; its cookie then opens a protected route.
			const person = await createPerson(t);
			const code = await requestCode(t, person.email);
			const signIn = (await run(
				eventFor(t, {
					path: '/api/auth/sign-in/email-otp',
					routeId: null,
					body: { email: person.email, otp: code }
				})
			)) as Response;
			expect(signIn.status).toBe(200);
			const cookie = signIn.headers
				.getSetCookie()
				.map((line) => line.split(';')[0])
				.join('; ');
			const event = eventFor(t, { path: '/courses', routeId: '/courses', cookie });
			expect(await run(event)).toBe(resolved);
			expect(event.locals.user?.id).toBe(person.id);
		});
	});
});

describe('the authentication hook when Redis cannot be reached', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	it('answers 503 for a route that needs a person, and lets a public route through', async () => {
		const person = await createPerson(t);
		t.redis.disconnect();
		const resolved = new Response('page');
		const resolve = vi.fn(() => Promise.resolve(resolved));
		const handle = createAuthentication(
			() => t,
			(routeId) => (routeId === '/open' ? 'public' : 'user')
		);
		const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const open = eventFor(t, { path: '/open', routeId: '/open', cookie: person.cookie });
			expect(await handle({ event: open, resolve })).toBe(resolved);
			expect(open.locals.user).toBeNull();

			const closed = eventFor(t, { path: '/courses', routeId: '/courses', cookie: person.cookie });
			const thrown = await Promise.resolve(handle({ event: closed, resolve })).catch(
				(error: unknown) => error
			);
			expect(isHttpError(thrown) && thrown.status).toBe(503);
		} finally {
			quiet.mockRestore();
			// So that the cleanup can remove the keys of this test.
			await t.redis.connect();
		}
	});
});
