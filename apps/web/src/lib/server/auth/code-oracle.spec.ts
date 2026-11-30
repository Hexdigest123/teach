import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { codeAttempts, codeRequestMinimumMs, refusalMinimumMs } from './rate-limit.ts';
import {
	call,
	createPerson,
	createTestAuth,
	requestCode,
	uniqueEmail,
	uniqueIp,
	type TestAuth
} from './testing.ts';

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
const codeRequestMs = 150;

describe('what the code sign-in tells about an address', () => {
	let t: TestAuth;

	beforeAll(async () => {
		t = await createTestAuth();
	});
	afterAll(() => t.cleanup());

	const attempts = Array.from({ length: codeAttempts + 2 }, (_, index) => index + 1);

	/** One attempt to sign in with a code, from an address of its own; the time it took is kept. */
	async function attempt(email: string, otp: string) {
		const started = performance.now();
		const response = await call(t, '/sign-in/email-otp', { body: { email, otp }, ip: uniqueIp() });
		const elapsed = performance.now() - started;
		return { ...(await seen(response)), elapsed };
	}

	/** Asks for a code the way the page does, for an address that may have no account. */
	const askForCode = (email: string) =>
		call(t, '/email-otp/send-verification-otp', {
			body: { email, type: 'sign-in' },
			ip: uniqueIp()
		});

	it('makes every refusal take at least a tenth of a second', () => {
		expect(refusalMinimumMs).toBeGreaterThanOrEqual(minimumMs);
	});

	it('is the same for an address with an account and one without, at every attempt', async () => {
		const person = await createPerson(t);
		const code = await requestCode(t, person.email);
		const wrong = code === '000000' ? '000001' : '000000';
		const stranger = uniqueEmail('stranger');
		expect((await askForCode(stranger)).status).toBe(200);

		for (const number of attempts) {
			// The sixth attempt has the right code: it must not sign in, and must not look different.
			const otp = number === codeAttempts + 1 ? code : wrong;
			const [known, unknown] = await Promise.all([
				attempt(person.email, otp),
				attempt(stranger, otp)
			]);
			const { elapsed: knownTime, ...knownSeen } = known;
			const { elapsed: unknownTime, ...unknownSeen } = unknown;
			expect(knownSeen, `attempt ${number}`).toEqual(unknownSeen);
			expect(knownSeen.status, `attempt ${number}`).toBe(400);
			expect(JSON.parse(knownSeen.body), `attempt ${number}`).toEqual({
				message: 'Invalid OTP',
				code: 'INVALID_OTP'
			});
			expect(knownSeen.headers.some(([name]) => name === 'set-cookie')).toBe(false);
			// Nothing about the time either: neither answer comes sooner than the minimum.
			expect(knownTime, `attempt ${number}`).toBeGreaterThanOrEqual(minimumMs - 5);
			expect(unknownTime, `attempt ${number}`).toBeGreaterThanOrEqual(minimumMs - 5);
		}
	});

	it('is the same when no code was asked for at all', async () => {
		const person = await createPerson(t);
		const stranger = uniqueEmail('stranger');
		for (const number of attempts) {
			const [known, unknown] = await Promise.all([
				attempt(person.email, '123456'),
				attempt(stranger, '123456')
			]);
			const { elapsed: knownTime, ...knownSeen } = known;
			const { elapsed: unknownTime, ...unknownSeen } = unknown;
			expect(knownSeen, `attempt ${number}`).toEqual(unknownSeen);
			expect(knownSeen.status).toBe(400);
			expect(knownTime).toBeGreaterThanOrEqual(minimumMs - 5);
			expect(unknownTime).toBeGreaterThanOrEqual(minimumMs - 5);
		}
	});

	it('is the same for a code that ran out', async () => {
		const person = await createPerson(t);
		const code = await requestCode(t, person.email);
		await t.database.pool.query(
			"update verification set expires_at = now() - interval '1 second' where identifier = $1",
			[`sign-in-otp-${person.email}`]
		);
		const [expired, unknown] = await Promise.all([
			attempt(person.email, code),
			attempt(uniqueEmail('stranger'), code)
		]);
		expect({ ...expired, elapsed: 0 }).toEqual({ ...unknown, elapsed: 0 });
		expect(expired.status).toBe(400);
	});

	it('still stops the account after five wrong attempts, and the right code does not sign in then', async () => {
		const person = await createPerson(t);
		const code = await requestCode(t, person.email);
		const wrong = code === '000000' ? '000001' : '000000';
		for (let number = 1; number <= codeAttempts; number++) {
			expect((await attempt(person.email, wrong)).status).toBe(400);
		}
		for (const otp of [code, code]) {
			const refused = await call(t, '/sign-in/email-otp', {
				body: { email: person.email, otp },
				ip: uniqueIp()
			});
			expect(refused.status).toBe(400);
			expect(refused.headers.getSetCookie()).toEqual([]);
		}
		// A new code is a new start.
		const fresh = await requestCode(t, person.email);
		const signedIn = await call(t, '/sign-in/email-otp', {
			body: { email: person.email, otp: fresh },
			ip: uniqueIp()
		});
		expect(signedIn.status).toBe(200);
	});

	it('answers a request for a code in the same way for every type, known address or not', async () => {
		const person = await createPerson(t);
		const stranger = uniqueEmail('stranger');
		for (const type of ['sign-in', 'forget-password', 'email-verification', 'change-email']) {
			const [known, unknown] = await Promise.all(
				[person.email, stranger].map(async (email) =>
					seen(
						await call(t, '/email-otp/send-verification-otp', {
							body: { email, type },
							ip: uniqueIp()
						})
					)
				)
			);
			expect(known, type).toEqual(unknown);
		}
	});

	it('takes as long to answer a request for a code for an address with an account as for one without', async () => {
		expect(codeRequestMinimumMs).toBeGreaterThanOrEqual(codeRequestMs);
		const person = await createPerson(t);
		const times = { known: [] as number[], unknown: [] as number[] };
		for (let request = 0; request < 3; request++) {
			for (const [kind, email] of [
				['known', request === 0 ? person.email : (await createPerson(t)).email],
				['unknown', uniqueEmail('stranger')]
			] as const) {
				const started = performance.now();
				const response = await askForCode(email);
				times[kind].push(performance.now() - started);
				expect(response.status).toBe(200);
				expect(await response.json()).toEqual({ success: true });
			}
		}
		for (const time of [...times.known, ...times.unknown]) {
			expect(time).toBeGreaterThanOrEqual(codeRequestMs - 5);
		}
	});

	it('answers the fourth request for a code in the same way for both, with the same wait', async () => {
		const person = await createPerson(t);
		const stranger = uniqueEmail('stranger');
		const answers = { known: [] as unknown[], unknown: [] as unknown[] };
		for (let number = 1; number <= 4; number++) {
			answers.known.push(await seen(await askForCode(person.email)));
			answers.unknown.push(await seen(await askForCode(stranger)));
		}
		expect(answers.known).toEqual(answers.unknown);
		expect((answers.known[3] as { status: number }).status).toBe(429);
	});
});
