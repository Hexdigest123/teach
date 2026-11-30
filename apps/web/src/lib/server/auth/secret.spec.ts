import { EnvError, publishedSecret } from '@teach/config';
import { describe, expect, it } from 'vitest';
import { createAuthServices } from './config.ts';
import { createPerson, createTestAuth } from './testing.ts';

// The secret of .env.example is published with the code. A site on https, where people sign
// in, does not run with it; a site on http, which is development, tests and CI, may.

const placeholder = `${publishedSecret}-0123456789abcdef`;

/** What the factory is given when nothing but the secret and the origin matters: it refuses first. */
const deps = (origin: string, secret: string) =>
	({ db: {}, redis: {}, mailer: {}, origin, secret }) as unknown as Parameters<
		typeof createAuthServices
	>[0];

describe('the secret that .env.example shows', () => {
	it.each([
		['as it is', placeholder],
		['with more around it', `before-${placeholder}-and-after-0123456789`],
		['in capitals', placeholder.toUpperCase()]
	])('is refused by whatever creates Better Auth for a site on https, %s', (_, secret) => {
		let thrown: unknown;
		try {
			createAuthServices(deps('https://teach.example.org', secret));
		} catch (error) {
			thrown = error;
		}
		expect(thrown).toBeInstanceOf(EnvError);
		const message = (thrown as EnvError).message;
		expect(message).toContain('BETTER_AUTH_SECRET');
		expect(message).not.toContain(secret);
		expect(message).not.toContain(publishedSecret);
	});

	it('is allowed for a site on http, where Better Auth works with it', async () => {
		const t = await createTestAuth({ secret: placeholder });
		try {
			const person = await createPerson(t);
			expect(person.cookie).toMatch(/better-auth\.session_token=/);
		} finally {
			await t.cleanup();
		}
	});

	it('does not stop a secret of its own for a site on https', async () => {
		const t = await createTestAuth({ origin: 'https://teach.example.org' });
		try {
			expect((await createPerson(t)).cookie).toContain('session_token=');
		} finally {
			await t.cleanup();
		}
	});
});
