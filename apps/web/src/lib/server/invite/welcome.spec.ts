import { isHttpError, isRedirect } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	call,
	cookieOf,
	createPerson,
	createTestAuth,
	jsonOf,
	type TestAuth,
	type TestPerson
} from '../auth/testing.ts';
import type { SessionUser } from '../auth/types.ts';
import { createVirtualAuthenticator } from '../auth/virtual-authenticator.ts';
import { loadWelcome, type WelcomeDeps, type WelcomeEvent } from './welcome.ts';

describe('the welcome page', () => {
	let t: TestAuth;
	let deps: WelcomeDeps;

	beforeAll(async () => {
		t = await createTestAuth();
		deps = { listPasskeys: (headers) => t.auth.api.listPasskeys({ headers }) };
	});
	afterAll(() => t.cleanup());

	const asUser = (person: TestPerson, name: string): SessionUser => ({
		id: person.id,
		email: person.email,
		name,
		role: 'member',
		locale: 'de',
		timeZone: 'UTC'
	});

	function eventFor(
		user: SessionUser | null,
		options: { cookie?: string; accept?: string } = {}
	): WelcomeEvent {
		const url = new URL(`${t.origin}/welcome`);
		const headers = new Headers();
		if (options.cookie !== undefined) headers.set('cookie', options.cookie);
		if (options.accept !== undefined) headers.set('accept', options.accept);
		return {
			locals: { theme: 'system', user, session: null },
			url,
			request: new Request(url, { headers }),
			isDataRequest: false
		};
	}

	/** What the load returns, or what it throws: a redirect or an HTTP error. */
	async function outcomeOf(event: WelcomeEvent) {
		try {
			return await loadWelcome(deps, event);
		} catch (thrown) {
			if (isRedirect(thrown)) return { redirect: thrown.location, status: thrown.status };
			if (isHttpError(thrown)) return { error: thrown.status };
			throw thrown;
		}
	}

	async function addPasskey(person: TestPerson): Promise<void> {
		const authenticator = createVirtualAuthenticator(t.origin);
		const options = await call(t, '/passkey/generate-register-options', { cookie: person.cookie });
		const cookie = `${person.cookie}; ${cookieOf(options)}`;
		const added = await call(t, '/passkey/verify-registration', {
			cookie,
			body: { response: authenticator.register((await jsonOf(options)) as never) }
		});
		expect(added.status).toBe(200);
	}

	it('welcomes a person who has no passkey yet, by name', async () => {
		const person = await createPerson(t);
		expect(
			await outcomeOf(eventFor(asUser(person, 'Ada Lovelace'), { cookie: person.cookie }))
		).toEqual({ name: 'Ada Lovelace' });
	});

	it('calls an account that has no name by its address', async () => {
		const person = await createPerson(t);
		expect(await outcomeOf(eventFor(asUser(person, ''), { cookie: person.cookie }))).toEqual({
			name: person.email
		});
	});

	it('sends someone who is not signed in to the sign-in page, and answers 401 to a request for JSON', async () => {
		expect(await outcomeOf(eventFor(null))).toEqual({
			redirect: '/sign-in?redirectTo=%2Fwelcome',
			status: 303
		});
		expect(await outcomeOf(eventFor(null, { accept: 'application/json' }))).toEqual({
			error: 401
		});
	});

	it('leads a person who has a passkey to the start, and shows the page to one who has none', async () => {
		const withPasskey = await createPerson(t);
		const without = await createPerson(t);
		await addPasskey(withPasskey);

		expect(
			await outcomeOf(eventFor(asUser(withPasskey, 'Has Passkey'), { cookie: withPasskey.cookie }))
		).toEqual({ redirect: '/', status: 303 });
		// The passkey of the first person is not the second person's.
		expect(
			await outcomeOf(eventFor(asUser(without, 'No Passkey'), { cookie: without.cookie }))
		).toEqual({ name: 'No Passkey' });
	});
});
