import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { blockedPaths, exposedPaths } from './handler.ts';
import { call, callHandler, createPerson, createTestAuth, type TestAuth } from './testing.ts';

const sourceDirectory = fileURLToPath(new URL('../../../', import.meta.url));

/** The files of the app that run in the browser, or can: everything but the server code and the tests. */
function browserFiles(): string[] {
	return readdirSync(sourceDirectory, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile() && /\.(ts|js|svelte)$/.test(entry.name))
		.map((entry) => join(entry.parentPath, entry.name))
		.filter((file) => {
			const path = relative(sourceDirectory, file).split(sep);
			const name = path.at(-1) ?? '';
			return (
				!path.includes('server') &&
				!path.includes('paraglide') &&
				!/\.(spec|test)\./.test(name) &&
				// hooks.server.ts, +page.server.ts and +server.ts run on the server only.
				!/server\.(ts|js)$/.test(name)
			);
		});
}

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

	it('that are exposed are exactly the ones the code of the browser calls', () => {
		const called = new Set<string>();
		const elsewhere: string[] = [];
		for (const file of browserFiles()) {
			const text = readFileSync(file, 'utf8');
			// `ask` and `postJson` of auth-api.ts take a path of Better Auth.
			for (const match of text.matchAll(/\b(?:ask|postJson)\(\s*'(\/[^']+)'/g)) {
				called.add(match[1] ?? '');
			}
			// Only auth-api.ts knows where Better Auth answers.
			if (text.includes('/api/auth') && !file.endsWith(`${sep}auth-api.ts`)) {
				elsewhere.push(relative(sourceDirectory, file));
			}
		}
		expect([...called].sort()).toEqual([...exposedPaths].sort());
		expect(elsewhere).toEqual([]);
	});

	it('answer 404 for what the browser does not call, with a session, to a read and to a write', async () => {
		const person = await createPerson(t);
		const closed = [
			'/get-session',
			'/list-sessions',
			'/revoke-session',
			'/revoke-sessions',
			'/revoke-other-sessions',
			'/sign-out',
			'/update-user',
			'/passkey/list-user-passkeys'
		];
		for (const path of closed) {
			expect(blockedPaths.has(path), path).toBe(true);
			for (const method of ['GET', 'POST'] as const) {
				const response = await call(t, path, {
					method,
					cookie: person.cookie,
					body: method === 'POST' ? { token: 'x' } : undefined
				});
				expect(response.status, `${method} ${path}`).toBe(404);
			}
		}
		// And the session is untouched by them.
		const session = await callHandler(t, '/get-session', { cookie: person.cookie });
		expect(await session.json()).toMatchObject({ user: { id: person.id } });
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
