import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { blockedPaths, exposedPaths } from './handler.ts';
import { call, callHandler, createTestAuth, type TestAuth } from './testing.ts';

interface Endpoint {
	path?: string;
	options?: { method?: string | string[] };
}

describe('the paths of Better Auth', () => {
	let t: TestAuth;
	let endpoints: Endpoint[];

	beforeAll(async () => {
		t = await createTestAuth();
		endpoints = Object.values(t.auth.api as unknown as Record<string, Endpoint>).filter(
			(endpoint) => endpoint.path !== undefined
		);
	});
	afterAll(() => t.cleanup());

	it('are all decided: each is either exposed or blocked, and none is on both lists', () => {
		const known = new Set([...exposedPaths, ...blockedPaths]);
		const undecided = endpoints.map((e) => e.path ?? '').filter((path) => !known.has(path));
		// A new path here comes from a plugin or an upgrade. Put it on one of the
		// two lists in handler.ts.
		expect(undecided).toEqual([]);

		const existing = new Set(endpoints.map((e) => e.path));
		const stale = [...known].filter((path) => !existing.has(path));
		expect(stale).toEqual([]);

		expect([...exposedPaths].filter((path) => blockedPaths.has(path))).toEqual([]);
	});

	it('answer 404 when blocked, even where Better Auth would answer', async () => {
		for (const path of blockedPaths) {
			const concrete = path.replace(':id', 'github').replace(':token', 'x');
			const response = await call(t, concrete, { body: {} });
			expect(response.status, path).toBe(404);
		}
	});

	it('are reached when exposed', async () => {
		for (const endpoint of endpoints) {
			if (endpoint.path === undefined || !exposedPaths.has(endpoint.path)) continue;
			const methods = [endpoint.options?.method ?? 'POST'].flat();
			const method = methods.includes('GET') ? 'GET' : 'POST';
			const response = await call(t, endpoint.path, {
				method,
				body: method === 'POST' ? {} : undefined
			});
			// Refused for lack of a session or of a valid body, but not "no such path".
			expect(response.status, endpoint.path).not.toBe(404);
		}
	});

	it('are not answered by guesses of the path of the invitation plugin', async () => {
		const response = await callHandler(t, '/accept-invitation', { body: { token: 'x' } });
		expect(response.status).toBe(404);
	});

	it('are not reached by a path that only starts like an exposed one', async () => {
		for (const path of ['/get-session/', '/get-session/x', '/passkey', '/sign-out/..%2fok']) {
			const response = await call(t, path, { body: {} });
			expect(response.status, path).toBe(404);
		}
	});
});
