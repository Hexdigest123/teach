import { isRedirect } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSignOut } from '../auth/sign-out.ts';
import {
	call,
	callHandler,
	cookieOf,
	createPerson,
	createTestAuth,
	requestCode,
	type TestAuth,
	type TestPerson
} from '../auth/testing.ts';
import {
	endOtherSessionsAction,
	endSessionAction,
	loadSessions,
	networkHint,
	type SessionDeps
} from './sessions.ts';
import { eventFor, thrownBy } from './testing.ts';

describe('the network hint of a session', () => {
	it.each([
		['84.150.33.7', { kind: 'public', text: '84.150.x.x' }],
		['203.0.113.250', { kind: 'public', text: '203.0.x.x' }],
		['10.20.30.40', { kind: 'local' }],
		['127.0.0.1', { kind: 'local' }],
		['192.168.1.20', { kind: 'local' }],
		['172.16.0.1', { kind: 'local' }],
		['172.31.255.1', { kind: 'local' }],
		['172.32.0.1', { kind: 'public', text: '172.32.x.x' }],
		['100.64.1.1', { kind: 'local' }],
		['169.254.1.1', { kind: 'local' }],
		['0.0.0.0', { kind: 'local' }],
		['2001:db8:1234:5678::', { kind: 'public', text: '2001:db8:1234::/48' }],
		['2a02:810d:1:2:3:4:5:6', { kind: 'public', text: '2a02:810d:1::/48' }],
		['::1', { kind: 'local' }],
		['::', { kind: 'local' }],
		['fd12:3456:789a::1', { kind: 'local' }],
		['fe80::1%eth0', { kind: 'local' }],
		['::ffff:84.150.33.7', { kind: 'public', text: '84.150.x.x' }],
		['::ffff:10.0.0.1', { kind: 'local' }]
	])('reduces %s to %j', (address, hint) => {
		expect(networkHint(address)).toEqual(hint);
	});

	it.each([
		null,
		undefined,
		'',
		' ',
		'not an address',
		'999.1.1.1',
		'1.2.3',
		'2001:db8::1::2',
		'g::1'
	])('says nothing for %j', (address) => {
		expect(networkHint(address)).toBeNull();
	});

	it('never gives back more of an address than its first two parts or three groups', () => {
		const text = JSON.stringify([
			networkHint('84.150.33.7'),
			networkHint('2001:db8:1234:5678:9abc:def0:1234:5678')
		]);
		expect(text).not.toContain('33');
		expect(text).not.toContain('5678');
		expect(text).not.toContain('def0');
	});
});

describe('the session settings', () => {
	let t: TestAuth;
	let deps: SessionDeps;

	beforeAll(async () => {
		t = await createTestAuth();
		deps = { auth: t.auth, signOut: (event) => createSignOut(t.auth)(event) };
	});
	afterAll(() => t.cleanup());

	/** A second sign-in of the person, by code, with a browser of its own. */
	async function signInAgain(person: TestPerson, userAgent: string, ip: string): Promise<string> {
		const mailed = t.mailer.sent.length;
		const response = await call(t, '/sign-in/email-otp', {
			body: { email: person.email, otp: await requestCode(t, person.email) },
			headers: { 'user-agent': userAgent },
			ip
		});
		expect(response.status).toBe(200);
		// The code, and the mail that tells the person about the sign-in, which is sent in the background.
		await t.mailer.waitFor(mailed + 2);
		return cookieOf(response);
	}

	const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';
	const safari =
		'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

	/** Whether a cookie still opens a session. */
	async function signedIn(cookie: string): Promise<boolean> {
		const response = await callHandler(t, '/get-session', { cookie });
		return ((await response.json()) as { user?: unknown } | null)?.user !== undefined;
	}

	const auditOf = async (actorId: string, action: string) =>
		(
			await t.database.pool.query<{ detail: Record<string, unknown> }>(
				'select detail from audit_log where actor_id = $1 and action = $2 order by id',
				[actorId, action]
			)
		).rows;

	const failure = (result: unknown) => result as { status: number; data: Record<string, unknown> };

	/** The person with two sessions: the first, from the invitation, and a second by code. */
	async function personWithTwoSessions() {
		const person = await createPerson(t, { ip: '84.150.33.7' });
		const second = await signInAgain(person, firefox, '10.1.2.3');
		return { person, second };
	}

	describe('listing', () => {
		it('lists the sessions of the person, this one first, in plain words and without anything secret', async () => {
			const { person, second } = await personWithTwoSessions();
			const loaded = await loadSessions(deps, await eventFor(t, { person }));
			expect(loaded.sessions).toHaveLength(2);
			const [mine, other] = loaded.sessions;
			expect(mine).toMatchObject({
				current: true,
				network: { kind: 'public', text: '84.150.x.x' }
			});
			expect(other).toMatchObject({
				current: false,
				device: 'Firefox (Linux)',
				network: { kind: 'local' }
			});
			expect(Object.keys(mine ?? {}).sort()).toEqual([
				'createdAt',
				'current',
				'device',
				'id',
				'lastActive',
				'network'
			]);

			// From the other session the same two are listed, with the marks the other way round.
			const fromSecond = await loadSessions(deps, await eventFor(t, { person, cookie: second }));
			expect(fromSecond.sessions.map((row) => row.current)).toEqual([true, false]);
			expect(fromSecond.sessions[0]?.id).toBe(other?.id);

			// Neither a token nor an address nor the text of a user agent leaves the server.
			const text = JSON.stringify(loaded);
			for (const secret of [
				second.split('=')[1]?.split('.')[0] ?? 'x',
				'10.1.2.3',
				'84.150.33',
				'Mozilla'
			]) {
				expect(text).not.toContain(secret);
			}
			expect(loaded.timeZone).toBe('UTC');
		});

		it('lists the sessions of no other person', async () => {
			const { person } = await personWithTwoSessions();
			const stranger = await createPerson(t);
			const loaded = await loadSessions(deps, await eventFor(t, { person: stranger }));
			expect(loaded.sessions).toHaveLength(1);
			expect(loaded.sessions[0]?.current).toBe(true);
			const mine = await loadSessions(deps, await eventFor(t, { person }));
			const ids = new Set(mine.sessions.map((row) => row.id));
			expect(ids.has(loaded.sessions[0]?.id ?? 'x')).toBe(false);
		});

		it('lists the sessions of a person whose session is older than a day', async () => {
			const { person } = await personWithTwoSessions();
			// The list of Better Auth refuses a session that old; this one does not.
			const token = decodeURIComponent(person.cookie.split('=')[1] ?? '').split('.')[0] ?? '';
			const stored = JSON.parse((await t.storage.get(token)) ?? '{}') as {
				session: { createdAt: string };
			};
			stored.session.createdAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
			await t.storage.set(token, JSON.stringify(stored), 29 * 24 * 60 * 60);
			expect((await callHandler(t, '/list-sessions', { cookie: person.cookie })).status).toBe(403);

			const loaded = await loadSessions(deps, await eventFor(t, { person }));
			expect(loaded.sessions).toHaveLength(2);
		});

		it('does not list a session that has run out', async () => {
			const { person } = await personWithTwoSessions();
			const later = new Date(Date.now() + 31 * 24 * 60 * 60 * 1000);
			const loaded = await loadSessions(
				{ ...deps, now: () => later },
				await eventFor(t, { person })
			);
			expect(loaded.sessions).toEqual([]);
		});

		it('sends someone who is not signed in to the sign-in page', async () => {
			const thrown = await thrownBy(async () =>
				loadSessions(deps, await eventFor(t, { person: null }))
			);
			expect(isRedirect(thrown)).toBe(true);
		});
	});

	describe('ending one', () => {
		it('ends another session of the person, writes it down, and leaves this one', async () => {
			const { person, second } = await personWithTwoSessions();
			const listed = await loadSessions(deps, await eventFor(t, { person }));
			const other = listed.sessions.find((row) => !row.current);
			const result = await endSessionAction(
				deps,
				await eventFor(t, { person, form: { id: other?.id ?? '' } })
			);
			expect(result).toEqual({ form: 'end', done: true, count: 1 });
			expect(await signedIn(second)).toBe(false);
			expect(await signedIn(person.cookie)).toBe(true);
			const [entry, ...more] = await auditOf(person.id, 'auth.session.revoke');
			expect(more).toEqual([]);
			expect(entry?.detail).toMatchObject({ scope: 'one' });
			expect((await loadSessions(deps, await eventFor(t, { person }))).sessions).toHaveLength(1);
		});

		it('is signing out when it ends the session the request comes from', async () => {
			const { person, second } = await personWithTwoSessions();
			const listed = await loadSessions(deps, await eventFor(t, { person }));
			const mine = listed.sessions.find((row) => row.current);
			const event = await eventFor(t, { person, form: { id: mine?.id ?? '' } });
			const thrown = await thrownBy(() => endSessionAction(deps, event));
			expect(isRedirect(thrown)).toBe(true);
			expect(thrown).toMatchObject({ status: 303, location: '/sign-in' });
			expect(await signedIn(person.cookie)).toBe(false);
			// The other session is the person's still.
			expect(await signedIn(second)).toBe(true);
			expect(await auditOf(person.id, 'auth.sign_out')).toHaveLength(1);
		});

		it('refuses the sessions of another person, by id and by token, as it refuses an id that nobody has', async () => {
			const { person } = await personWithTwoSessions();
			const owner = await personWithTwoSessions();
			const theirs = await loadSessions(deps, await eventFor(t, { person: owner.person }));
			const theirToken = decodeURIComponent(owner.second.split('=')[1] ?? '').split('.')[0] ?? 'x';
			const answers = [];
			for (const id of [
				theirs.sessions[0]?.id ?? '',
				theirs.sessions[1]?.id ?? '',
				theirToken,
				'no-such-session',
				'a'.repeat(32)
			]) {
				answers.push(
					failure(await endSessionAction(deps, await eventFor(t, { person, form: { id } })))
				);
			}
			for (const answer of answers) {
				expect(answer.status).toBe(404);
				expect(answer.data).toEqual({ form: 'end', problem: 'not_found' });
			}
			// Nothing of the other person ended, and nothing was written down for it.
			expect(await signedIn(owner.person.cookie)).toBe(true);
			expect(await signedIn(owner.second)).toBe(true);
			expect(await auditOf(person.id, 'auth.session.revoke')).toEqual([]);
			expect(await auditOf(owner.person.id, 'auth.session.revoke')).toEqual([]);
		});

		it.each([null, '', 'x'.repeat(129)])(
			'refuses the id %j as a form that is not valid',
			async (id) => {
				const person = await createPerson(t);
				const event = await eventFor(t, { person, form: id === null ? {} : { id } });
				const result = failure(await endSessionAction(deps, event));
				expect(result.status).toBe(400);
				expect(result.data).toEqual({ form: 'end', problem: 'invalid_form' });
				expect(await signedIn(person.cookie)).toBe(true);
			}
		);

		it('sends someone who is not signed in to the sign-in page and ends nothing', async () => {
			const { person } = await personWithTwoSessions();
			const listed = await loadSessions(deps, await eventFor(t, { person }));
			const thrown = await thrownBy(async () =>
				endSessionAction(
					deps,
					await eventFor(t, { person: null, form: { id: listed.sessions[1]?.id ?? '' } })
				)
			);
			expect(isRedirect(thrown)).toBe(true);
			expect((await loadSessions(deps, await eventFor(t, { person }))).sessions).toHaveLength(2);
		});
	});

	describe('ending the others', () => {
		it('ends every session but this one, and writes it down', async () => {
			const { person, second } = await personWithTwoSessions();
			const third = await signInAgain(person, safari, '10.4.5.6');
			const result = await endOtherSessionsAction(deps, await eventFor(t, { person, form: {} }));
			expect(result).toEqual({ form: 'others', done: true, count: 2 });
			expect(await signedIn(person.cookie)).toBe(true);
			expect(await signedIn(second)).toBe(false);
			expect(await signedIn(third)).toBe(false);
			const [entry, ...more] = await auditOf(person.id, 'auth.session.revoke');
			expect(more).toEqual([]);
			expect(entry?.detail).toMatchObject({ scope: 'others' });
		});

		it('does nothing, and writes nothing down, when there are no others', async () => {
			const person = await createPerson(t);
			const result = await endOtherSessionsAction(deps, await eventFor(t, { person, form: {} }));
			expect(result).toEqual({ form: 'others', done: true, count: 0 });
			expect(await signedIn(person.cookie)).toBe(true);
			expect(await auditOf(person.id, 'auth.session.revoke')).toEqual([]);
		});

		it('never ends the sessions of another person', async () => {
			const { person } = await personWithTwoSessions();
			const other = await personWithTwoSessions();
			await endOtherSessionsAction(deps, await eventFor(t, { person, form: {} }));
			expect(await signedIn(other.person.cookie)).toBe(true);
			expect(await signedIn(other.second)).toBe(true);
		});

		it('sends someone who is not signed in to the sign-in page', async () => {
			const thrown = await thrownBy(async () =>
				endOtherSessionsAction(deps, await eventFor(t, { person: null, form: {} }))
			);
			expect(isRedirect(thrown)).toBe(true);
		});
	});
});
