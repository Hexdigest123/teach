import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { registerPasskeyFor } from '../settings/testing.ts';
import { exposedPaths } from './handler.ts';
import { refusalMinimumMs } from './rate-limit.ts';
import {
	call,
	callHandler,
	cookieOf,
	createPerson,
	createTestAuth,
	jsonOf,
	requestCode,
	uniqueEmail,
	uniqueIp,
	type TestAuth,
	type TestPerson
} from './testing.ts';
import { createVirtualAuthenticator, type VirtualAuthenticator } from './virtual-authenticator.ts';

/** All of what a client can see of a response: status, headers but the date, and the body as sent. */
async function seen(response: Response) {
	return {
		status: response.status,
		headers: [...response.headers.entries()].filter(([name]) => name !== 'date').sort(),
		body: await response.text()
	};
}

// Written out and not read from the setting, so that lowering the setting fails here.
const minimumMs = 100;

/**
 * Every path of Better Auth that the browser calls, used by a second person who is signed
 * in, with what belongs to a first person: the address, a code that was mailed, a passkey.
 * The second person gets the answer of someone who guessed, and nothing of the first.
 */
describe('what the paths that the browser calls tell a second person', () => {
	let t: TestAuth;
	let first: TestPerson;
	let second: TestPerson;
	let firstKey: VirtualAuthenticator;
	let secondKey: VirtualAuthenticator;

	beforeAll(async () => {
		t = await createTestAuth();
		first = await createPerson(t);
		second = await createPerson(t);
		firstKey = createVirtualAuthenticator(t.origin);
		secondKey = createVirtualAuthenticator(t.origin);
		await registerPasskeyFor(t, first, firstKey, 'First laptop');
		await registerPasskeyFor(t, second, secondKey, 'Second laptop');
	});
	afterAll(() => t.cleanup());

	it('are six, and all of them are covered here', () => {
		expect([...exposedPaths].sort()).toEqual([
			'/email-otp/send-verification-otp',
			'/passkey/generate-authenticate-options',
			'/passkey/generate-register-options',
			'/passkey/verify-authentication',
			'/passkey/verify-registration',
			'/sign-in/email-otp'
		]);
	});

	it('/sign-in/email-otp refuses the address of the first person as it refuses one nobody has', async () => {
		await requestCode(t, first.email);
		const stranger = uniqueEmail('stranger');
		for (const otp of ['000000', '111111', '222222']) {
			const [ofFirst, ofNobody] = await Promise.all(
				[first.email, stranger].map(async (email) =>
					seen(
						await call(t, '/sign-in/email-otp', {
							cookie: second.cookie,
							body: { email, otp },
							ip: uniqueIp()
						})
					)
				)
			);
			expect(ofFirst, otp).toEqual(ofNobody);
			expect(ofFirst.status).toBe(400);
			expect(ofFirst.headers.some(([name]) => name === 'set-cookie')).toBe(false);
		}
		// The session of the second person is still theirs.
		const session = await jsonOf(await callHandler(t, '/get-session', { cookie: second.cookie }));
		expect(session).toMatchObject({ user: { id: second.id } });
	});

	it('/email-otp/send-verification-otp answers for the address of the first person as for one nobody has, and mails the first person alone', async () => {
		const stranger = uniqueEmail('stranger');
		const before = t.mailer.sent.length;
		const [ofFirst, ofNobody] = await Promise.all(
			[first.email, stranger].map(async (email) =>
				seen(
					await call(t, '/email-otp/send-verification-otp', {
						cookie: second.cookie,
						body: { email, type: 'sign-in' },
						ip: uniqueIp()
					})
				)
			)
		);
		expect(ofFirst).toEqual(ofNobody);
		expect(ofFirst.status).toBe(200);
		await t.mailer.waitFor(before + 1);
		await new Promise((resolve) => setTimeout(resolve, 100));
		const recipients = t.mailer.sent.slice(before).map((message) => message.to);
		expect(recipients).toEqual([first.email]);
	});

	it('/passkey/generate-authenticate-options names the passkeys of the person who asks, and of nobody else', async () => {
		const options = (await jsonOf(
			await call(t, '/passkey/generate-authenticate-options', { cookie: second.cookie })
		)) as { allowCredentials?: { id: string }[] };
		expect(options.allowCredentials?.map((credential) => credential.id)).toEqual([
			secondKey.credentialId
		]);

		// Without a session there is no name in it at all.
		const anonymous = (await jsonOf(await call(t, '/passkey/generate-authenticate-options'))) as {
			allowCredentials?: unknown[];
		};
		expect(anonymous.allowCredentials ?? []).toEqual([]);
	});

	it('/passkey/verify-authentication refuses a passkey of the first person that answers wrongly as it refuses one nobody has', async () => {
		const unregistered = createVirtualAuthenticator(t.origin);
		const garbled = (answer: unknown) => ({
			...(answer as object),
			response: {
				...(answer as { response: object }).response,
				signature: Buffer.alloc(70, 7).toString('base64url')
			}
		});
		const attempt = async (key: VirtualAuthenticator) => {
			const options = await call(t, '/passkey/generate-authenticate-options', {
				cookie: second.cookie
			});
			const started = performance.now();
			const response = await call(t, '/passkey/verify-authentication', {
				cookie: `${second.cookie}; ${cookieOf(options)}`,
				body: { response: garbled(key.authenticate((await jsonOf(options)) as never)) }
			});
			return { ...(await seen(response)), elapsed: performance.now() - started };
		};

		const { elapsed: ofFirstTime, ...ofFirst } = await attempt(firstKey);
		const { elapsed: ofNobodyTime, ...ofNobody } = await attempt(unregistered);
		expect(ofFirst).toEqual(ofNobody);
		expect(ofFirst.status).toBe(401);
		expect(ofFirst.headers.some(([name]) => name === 'set-cookie')).toBe(false);
		expect(ofFirstTime).toBeGreaterThanOrEqual(minimumMs - 5);
		expect(ofNobodyTime).toBeGreaterThanOrEqual(minimumMs - 5);
		expect(refusalMinimumMs).toBeGreaterThanOrEqual(minimumMs);
	});

	it('/passkey/generate-register-options excludes the passkeys of the person who asks, and of nobody else', async () => {
		const options = (await jsonOf(
			await call(t, '/passkey/generate-register-options', { cookie: second.cookie })
		)) as { user: { name: string }; excludeCredentials?: { id: string }[] };
		expect(options.user.name).toBe(second.email);
		expect(options.excludeCredentials?.map((credential) => credential.id)).toEqual([
			secondKey.credentialId
		]);
	});

	it('/passkey/verify-registration does not take a passkey of the first person for the second, or change it', async () => {
		const clash = createVirtualAuthenticator(t.origin, { credentialId: firstKey.credentialId });
		const options = await call(t, '/passkey/generate-register-options', {
			cookie: second.cookie
		});
		const response = await call(t, '/passkey/verify-registration', {
			cookie: `${second.cookie}; ${cookieOf(options)}`,
			body: { response: clash.register((await jsonOf(options)) as never), name: 'Taken over' }
		});
		// The answer is the calm one for any duplicate, and it is not the 500 of a database.
		expect(response.status).toBe(400);
		// Nothing of the first person is in the answer.
		const text = await response.text();
		expect(JSON.parse(text)).toEqual({
			message: 'This passkey could not be added',
			code: 'PASSKEY_NOT_ADDED'
		});
		for (const secret of [first.id, first.email, firstKey.credentialId]) {
			expect(text).not.toContain(secret);
		}
		const { rows } = await t.database.pool.query<{ user_id: string; name: string }>(
			'select user_id, name from passkey where credential_id = $1',
			[firstKey.credentialId]
		);
		expect(rows).toEqual([{ user_id: first.id, name: 'First laptop' }]);
	});
});
