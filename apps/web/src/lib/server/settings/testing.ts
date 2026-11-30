import type { Cookies, RequestEvent } from '@sveltejs/kit';
import type { Locale } from '@teach/core';
import type { TestAuth, TestPerson } from '../auth/testing.ts';
import { uniqueIp } from '../auth/testing.ts';

// Helpers for the tests of the settings code: a request event as the routes
// receive it, with the person that a real session of Better Auth gives.

/** A cookie that a handler wrote to the response. */
export interface WrittenCookie {
	name: string;
	value: string;
	options: Record<string, unknown>;
}

export type TestEvent = Pick<
	RequestEvent,
	'locals' | 'url' | 'request' | 'isDataRequest' | 'getClientAddress' | 'cookies'
> & { written: WrittenCookie[] };

export interface TestEventOptions {
	/** Whose request it is: a person with a session, or nobody. */
	person: TestPerson | null;
	path?: string;
	/** The fields of a form that is posted. */
	form?: Record<string, string>;
	/** The body of a request that sends JSON. */
	json?: unknown;
	address?: string;
	/** Headers the client sends in addition to the cookie. */
	headers?: Record<string, string>;
	/** The cookies the browser holds, besides the session. */
	cookies?: Record<string, string>;
	/** Overrides the cookie header of the person, as a request with another session. */
	cookie?: string;
}

/** A request event; the person is looked up as the authentication hook does. */
export async function eventFor(t: TestAuth, options: TestEventOptions): Promise<TestEvent> {
	const { person, path = '/settings/profile', form, json, address = uniqueIp() } = options;
	const headers = new Headers(options.headers);
	const cookie = options.cookie ?? person?.cookie;
	if (cookie !== undefined) headers.set('cookie', cookie);
	if (json !== undefined) headers.set('content-type', 'application/json');
	const posted = form !== undefined || json !== undefined;
	const url = new URL(path, t.origin);
	const request = new Request(url, {
		method: posted ? 'POST' : 'GET',
		headers,
		body:
			json !== undefined
				? JSON.stringify(json)
				: form === undefined
					? undefined
					: new URLSearchParams(form)
	});

	const found =
		person === null && options.cookie === undefined
			? null
			: await t.auth.api.getSession({ headers: new Headers({ cookie: cookie ?? '' }) });
	const jar = new Map(Object.entries(options.cookies ?? {}));
	const written: WrittenCookie[] = [];
	const cookies = {
		get: (name: string) => jar.get(name),
		set: (name: string, value: string, cookieOptions: Record<string, unknown>) => {
			jar.set(name, value);
			written.push({ name, value, options: cookieOptions });
		}
	} as unknown as Cookies;

	return {
		locals: {
			theme: 'system',
			user:
				found === null
					? null
					: {
							id: found.user.id,
							email: found.user.email,
							name: found.user.name,
							role: found.user.role as 'admin' | 'member',
							locale: found.user.locale as Locale,
							timeZone: found.user.timeZone
						},
			session: found === null ? null : { id: found.session.id, expiresAt: found.session.expiresAt }
		},
		url,
		request,
		isDataRequest: false,
		getClientAddress: () => address,
		cookies,
		written
	};
}

/** What a call throws: a redirect, an HTTP error, or nothing at all. */
export async function thrownBy(run: () => unknown): Promise<unknown> {
	try {
		await run();
	} catch (thrown) {
		return thrown;
	}
	return undefined;
}
