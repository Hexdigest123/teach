import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { callHandler, createPerson, createTestAuth, jsonOf, type TestAuth } from './testing.ts';

describe('the Better Auth handler', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	it('starts a session for a person who accepted an invitation', async () => {
		const person = await createPerson(t);
		expect(person.cookie).toMatch(/better-auth\.session_token=/);

		const response = await callHandler(t, '/get-session', { cookie: person.cookie });
		expect(response.status).toBe(200);
		const body = await jsonOf(response);
		expect(body).toMatchObject({
			user: { id: person.id, email: person.email, role: 'member', locale: 'de', timeZone: 'UTC' }
		});
	});
});
