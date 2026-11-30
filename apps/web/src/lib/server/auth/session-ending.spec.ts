import { createSessionEnder } from '@teach/auth';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	call,
	callHandler,
	cookieOf,
	createPerson,
	createTestAuth,
	jsonOf,
	requestCode,
	type TestAuth
} from './testing.ts';

// The command line ends sessions with the code of @teach/auth, which is not the web app's
// instance of Better Auth. These tests make the sessions with the app's own Better Auth, end
// them with that code, and ask the app's handler whether they still authenticate.
describe('ending the sessions of a person from outside the web server', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	const ender = () =>
		createSessionEnder({
			db: t.database.db,
			redis: t.redis,
			origin: t.origin,
			secret: t.secret,
			keyPrefix: t.keyPrefix
		});

	const session = async (cookie: string) =>
		(await callHandler(t, '/get-session', { cookie })).json() as Promise<unknown>;

	it('ends the session of one person, so that get-session answers null, and not the session of another', async () => {
		const person = await createPerson(t);
		const other = await createPerson(t);
		expect(
			await jsonOf(await callHandler(t, '/get-session', { cookie: person.cookie }))
		).toMatchObject({
			user: { id: person.id }
		});

		expect(await ender().endSessions(person.id)).toBe(1);

		expect(await session(person.cookie)).toBeNull();
		expect(
			await jsonOf(await callHandler(t, '/get-session', { cookie: other.cookie }))
		).toMatchObject({
			user: { id: other.id }
		});
	});

	it('ends the sessions that a person has on several devices', async () => {
		const person = await createPerson(t);
		const email = person.email;
		// A second device signs in with a code, as a person does.
		const code = await requestCode(t, email);
		const second = cookieOf(await call(t, '/sign-in/email-otp', { body: { email, otp: code } }));
		expect(await jsonOf(await callHandler(t, '/get-session', { cookie: second }))).toMatchObject({
			user: { id: person.id }
		});

		expect(await ender().endSessions(person.id)).toBe(2);

		expect(await session(person.cookie)).toBeNull();
		expect(await session(second)).toBeNull();
	});
});
