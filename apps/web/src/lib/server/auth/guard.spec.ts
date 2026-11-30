import { isHttpError, isRedirect } from '@sveltejs/kit';
import { describe, expect, it } from 'vitest';
import { requireAdmin, requireUser, signInLocation, type GuardEvent } from './guard.ts';
import type { SessionUser } from './types.ts';

const member: SessionUser = {
	id: '1',
	email: 'member@example.org',
	name: '',
	role: 'member',
	locale: 'de',
	timeZone: 'UTC'
};
const admin: SessionUser = { ...member, id: '2', email: 'admin@example.org', role: 'admin' };

function eventFor(
	user: SessionUser | null,
	options: {
		url?: string;
		method?: string;
		accept?: string;
		isDataRequest?: boolean;
		enhancedForm?: boolean;
	} = {}
): GuardEvent {
	const headers = new Headers();
	if (options.accept !== undefined) headers.set('accept', options.accept);
	if (options.enhancedForm) headers.set('x-sveltekit-action', 'true');
	return {
		locals: { theme: 'system', user, session: null },
		url: new URL(options.url ?? 'http://localhost:5173/courses?tab=skills'),
		request: new Request('http://localhost:5173/', { method: options.method ?? 'GET', headers }),
		isDataRequest: options.isDataRequest ?? false
	};
}

/** What the guard throws for this event. */
function refusal(run: () => unknown): unknown {
	try {
		run();
	} catch (thrown) {
		return thrown;
	}
	throw new Error('expected the guard to refuse');
}

describe('signInLocation', () => {
	it('names the place the person wanted, for a page', () => {
		expect(signInLocation(eventFor(null))).toBe('/sign-in?redirectTo=%2Fcourses%3Ftab%3Dskills');
		expect(signInLocation(eventFor(null, { method: 'HEAD' }))).toContain('redirectTo=');
	});

	it('does not, for a form that was sent', () => {
		expect(signInLocation(eventFor(null, { method: 'POST' }))).toBe('/sign-in');
	});

	it.each([
		['a host', 'http://localhost:5173//evil.example/path'],
		['a host through dot segments', 'http://localhost:5173/..//evil.example'],
		['a backslash host', 'http://localhost:5173/\\evil.example']
	])('never sends a person to %s', (_, url) => {
		const location = signInLocation(eventFor(null, { url }));
		expect(location).not.toMatch(/evil/);
		expect(location).toBe('/sign-in');
	});

	it('encodes the place, so it stays one value of one parameter', () => {
		const location = signInLocation(
			eventFor(null, { url: 'http://localhost:5173/a?next=/b&redirectTo=//evil.example' })
		);
		expect(new URL(location, 'http://localhost').searchParams.getAll('redirectTo')).toEqual([
			'/a?next=/b&redirectTo=//evil.example'
		]);
	});
});

describe('requireUser', () => {
	it('returns the person who is signed in', () => {
		expect(requireUser(eventFor(member))).toBe(member);
	});

	it('redirects a person who is not signed in to the sign-in page, with a see-other status', () => {
		const thrown = refusal(() => requireUser(eventFor(null)));
		expect(isRedirect(thrown) && thrown.status).toBe(303);
		expect(isRedirect(thrown) && thrown.location).toBe(
			'/sign-in?redirectTo=%2Fcourses%3Ftab%3Dskills'
		);
	});

	it('answers 401 to a request that asks for JSON', () => {
		const thrown = refusal(() => requireUser(eventFor(null, { accept: 'application/json' })));
		expect(isHttpError(thrown) && thrown.status).toBe(401);
	});

	it('redirects a request that accepts HTML as well, and a data request of the router', () => {
		const both = refusal(() =>
			requireUser(eventFor(null, { accept: 'text/html,application/json;q=0.9' }))
		);
		expect(isRedirect(both)).toBe(true);
		const data = refusal(() =>
			requireUser(eventFor(null, { accept: 'application/json', isDataRequest: true }))
		);
		expect(isRedirect(data)).toBe(true);
	});

	it('redirects an enhanced form, which hands a redirect to the page by itself', () => {
		const thrown = refusal(() =>
			requireUser(
				eventFor(null, { accept: 'application/json', method: 'POST', enhancedForm: true })
			)
		);
		expect(isRedirect(thrown) && thrown.location).toBe('/sign-in');
	});
});

describe('requireAdmin', () => {
	it('returns an admin', () => {
		expect(requireAdmin(eventFor(admin))).toBe(admin);
	});

	it('refuses a member with 403, and does not redirect them to sign in again', () => {
		const thrown = refusal(() => requireAdmin(eventFor(member)));
		expect(isHttpError(thrown) && thrown.status).toBe(403);
	});

	it('sends a person who is not signed in to the sign-in page', () => {
		expect(isRedirect(refusal(() => requireAdmin(eventFor(null))))).toBe(true);
	});
});
