import { isHttpError, isRedirect } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cookieName } from '#lib/paraglide/runtime.js';
import {
	callHandler,
	createPerson,
	createTestAuth,
	jsonOf,
	type TestAuth
} from '../auth/testing.ts';
import { loadProfile, updateLanguage, updateProfile, type ProfileDeps } from './profile.ts';
import { eventFor, thrownBy } from './testing.ts';

describe('the profile settings', () => {
	let t: TestAuth;
	let deps: ProfileDeps;

	beforeAll(async () => {
		t = await createTestAuth();
		deps = { auth: t.auth, audit: (event, entry) => t.auditor.fromEvent(event, entry) };
	});
	afterAll(() => t.cleanup());

	const rowOf = async (id: string) =>
		(
			await t.database.pool.query<{
				name: string;
				locale: string;
				time_zone: string;
				role: string;
				email: string;
			}>('select name, locale, time_zone, role, email from "user" where id = $1', [id])
		).rows[0];

	const auditOf = async (actorId: string, action = 'profile.update') =>
		(
			await t.database.pool.query<{ detail: Record<string, unknown>; entity_id: string }>(
				'select detail, entity_id from audit_log where actor_id = $1 and action = $2 order by id',
				[actorId, action]
			)
		).rows;

	/** The result of an action that refuses with `fail`: its status and data. */
	const failure = (result: unknown) => result as { status: number; data: Record<string, unknown> };

	describe('showing', () => {
		it('gives the name, address, language and time zone of the signed-in person only', async () => {
			const person = await createPerson(t);
			const other = await createPerson(t);
			const loaded = loadProfile(await eventFor(t, { person }));
			expect(loaded).toEqual({
				profile: { name: 'Test Person', email: person.email, locale: 'de', timeZone: 'UTC' },
				saved: false
			});
			expect(JSON.stringify(loaded)).not.toContain(other.email);
		});

		it('sends someone who is not signed in to the sign-in page', async () => {
			const thrown = await thrownBy(async () => loadProfile(await eventFor(t, { person: null })));
			expect(isRedirect(thrown)).toBe(true);
			expect((thrown as { status: number }).status).toBe(303);
			expect((thrown as { location: string }).location).toContain('/sign-in');
		});
	});

	describe('saving', () => {
		it('changes the name and the time zone, and the sessions see it at once', async () => {
			const person = await createPerson(t);
			const result = await updateProfile(
				deps,
				await eventFor(t, {
					person,
					form: { name: '  Ada Lovelace ', locale: 'de', timeZone: 'europe/berlin' }
				})
			);
			expect(result).toEqual({
				form: 'profile',
				saved: true,
				values: { name: 'Ada Lovelace', locale: 'de', timeZone: 'Europe/Berlin' }
			});
			expect(await rowOf(person.id)).toMatchObject({
				name: 'Ada Lovelace',
				time_zone: 'Europe/Berlin',
				locale: 'de'
			});
			// What the next request sees comes from the session, which Better Auth keeps in step.
			const next = await eventFor(t, { person });
			expect(next.locals.user).toMatchObject({ name: 'Ada Lovelace', timeZone: 'Europe/Berlin' });
		});

		it('writes down which fields changed and not what they became', async () => {
			const person = await createPerson(t);
			await updateProfile(
				deps,
				await eventFor(t, {
					person,
					form: { name: 'Secret Name', locale: 'de', timeZone: 'Asia/Tokyo' }
				})
			);
			const entries = await auditOf(person.id);
			expect(entries).toHaveLength(1);
			expect(entries[0]?.entity_id).toBe(person.id);
			expect(entries[0]?.detail).toEqual({ fields: ['name', 'timeZone'], schema_version: 1 });
			expect(JSON.stringify(entries)).not.toContain('Secret Name');
			expect(JSON.stringify(entries)).not.toContain('Tokyo');
		});

		it('changes the language, sends the person on to a page in it and keeps the cookie in step', async () => {
			const person = await createPerson(t);
			const event = await eventFor(t, {
				person,
				cookies: { [cookieName]: 'de' },
				form: { name: 'Test Person', locale: 'en', timeZone: 'UTC' }
			});
			const thrown = await thrownBy(() => updateProfile(deps, event));
			expect(isRedirect(thrown)).toBe(true);
			expect(thrown).toMatchObject({ status: 303, location: '/settings/profile?saved=profile' });
			expect((await rowOf(person.id))?.locale).toBe('en');
			expect(event.written).toMatchObject([{ name: cookieName, value: 'en' }]);
			expect((await auditOf(person.id))[0]?.detail).toMatchObject({ fields: ['locale'] });
		});

		it('keeps a person who has no name yet from being stopped by it, and says nothing when nothing changed', async () => {
			const person = await createPerson(t);
			const event = await eventFor(t, {
				person,
				form: { name: '', locale: 'de', timeZone: 'UTC' }
			});
			// An account made before names were asked for.
			if (event.locals.user !== null) event.locals.user.name = '';
			const unchanged = await updateProfile(deps, event);
			expect(unchanged).toMatchObject({ form: 'profile', saved: true });
			expect(await auditOf(person.id)).toEqual([]);
		});

		it.each([
			['an empty name', { name: ' ', locale: 'de', timeZone: 'UTC' }, 'invalid_name'],
			[
				'a name of 61 characters',
				{ name: 'a'.repeat(61), locale: 'de', timeZone: 'UTC' },
				'invalid_name'
			],
			[
				'a name with a line break',
				{ name: 'Ada\nLovelace', locale: 'de', timeZone: 'UTC' },
				'invalid_name'
			],
			[
				'a language that does not exist',
				{ name: 'Ada', locale: 'fr', timeZone: 'UTC' },
				'invalid_locale'
			],
			['no language', { name: 'Ada', locale: '', timeZone: 'UTC' }, 'invalid_locale'],
			[
				'a time zone that does not exist',
				{ name: 'Ada', locale: 'de', timeZone: 'Mars/Base' },
				'invalid_time_zone'
			],
			['no time zone', { name: 'Ada', locale: 'de', timeZone: '' }, 'invalid_time_zone']
		])('refuses %s and changes nothing', async (_, form, problem) => {
			const person = await createPerson(t);
			const result = failure(await updateProfile(deps, await eventFor(t, { person, form })));
			expect(result.status).toBe(400);
			expect(result.data).toMatchObject({ form: 'profile', problem });
			expect(await rowOf(person.id)).toMatchObject({
				name: 'Test Person',
				locale: 'de',
				time_zone: 'UTC'
			});
			expect(await auditOf(person.id)).toEqual([]);
		});

		it('takes a name of 60 characters, counted as a person sees them', async () => {
			const person = await createPerson(t);
			const name = '𝔸'.repeat(60);
			await updateProfile(
				deps,
				await eventFor(t, { person, form: { name, locale: 'de', timeZone: 'UTC' } })
			);
			expect((await rowOf(person.id))?.name).toBe(name);
		});

		it('never changes the role or the address, whatever the form carries', async () => {
			const person = await createPerson(t);
			await updateProfile(
				deps,
				await eventFor(t, {
					person,
					form: {
						name: 'Mia',
						locale: 'de',
						timeZone: 'UTC',
						role: 'admin',
						email: 'someone.else@example.org',
						id: '00000000-0000-0000-0000-000000000000'
					}
				})
			);
			expect(await rowOf(person.id)).toMatchObject({
				name: 'Mia',
				role: 'member',
				email: person.email
			});
		});

		it('changes only the account of the signed-in person', async () => {
			const person = await createPerson(t);
			const other = await createPerson(t);
			await updateProfile(
				deps,
				await eventFor(t, {
					person,
					form: { name: 'Ada', locale: 'en', timeZone: 'Asia/Tokyo', userId: other.id }
				})
			).catch(() => undefined);
			expect(await rowOf(other.id)).toMatchObject({
				name: 'Test Person',
				locale: 'de',
				time_zone: 'UTC'
			});
			expect(await auditOf(other.id)).toEqual([]);
		});

		it('sends someone who is not signed in to the sign-in page and changes nothing', async () => {
			const person = await createPerson(t);
			const event = await eventFor(t, {
				person: null,
				form: { name: 'Eve', locale: 'en', timeZone: 'Asia/Tokyo' }
			});
			const thrown = await thrownBy(() => updateProfile(deps, event));
			expect(isRedirect(thrown)).toBe(true);
			expect(await rowOf(person.id)).toMatchObject({ name: 'Test Person' });
		});
	});

	describe('the language switch', () => {
		it('stores the language on the account, writes it down and sets the cookie', async () => {
			const person = await createPerson(t);
			const event = await eventFor(t, {
				person,
				path: '/settings/language',
				json: { locale: 'en' }
			});
			expect(await updateLanguage(deps, event, 'en')).toBe(true);
			expect((await rowOf(person.id))?.locale).toBe('en');
			expect((await eventFor(t, { person })).locals.user?.locale).toBe('en');
			expect(event.written).toMatchObject([{ name: cookieName, value: 'en' }]);
			expect((await auditOf(person.id))[0]?.detail).toMatchObject({ fields: ['locale'] });
		});

		it('is content with the language the account has, and writes nothing down', async () => {
			const person = await createPerson(t);
			expect(await updateLanguage(deps, await eventFor(t, { person }), 'de')).toBe(true);
			expect(await auditOf(person.id)).toEqual([]);
		});

		it.each(['fr', '', 'EN', null, 7, { locale: 'en' }])('refuses %j', async (chosen) => {
			const person = await createPerson(t);
			expect(await updateLanguage(deps, await eventFor(t, { person }), chosen)).toBe(false);
			expect((await rowOf(person.id))?.locale).toBe('de');
		});

		it('is refused for someone who is not signed in', async () => {
			const thrown = await thrownBy(async () =>
				updateLanguage(deps, await eventFor(t, { person: null }), 'en')
			);
			expect(isRedirect(thrown) || isHttpError(thrown)).toBe(true);
		});
	});

	describe('through the paths of Better Auth that the browser can reach', () => {
		it('cannot set the role', async () => {
			const person = await createPerson(t);
			const response = await callHandler(t, '/update-user', {
				cookie: person.cookie,
				body: { role: 'admin' }
			});
			expect(response.ok).toBe(false);
			expect((await rowOf(person.id))?.role).toBe('member');
		});

		it('takes a name only as the app writes names: trimmed, 1 to 60 characters', async () => {
			const person = await createPerson(t);
			for (const name of ['', ' Ada ', 'a'.repeat(61), 'Ada\u0000', 7]) {
				const response = await callHandler(t, '/update-user', {
					cookie: person.cookie,
					body: { name }
				});
				expect(response.status, JSON.stringify(name)).toBe(400);
				expect(await jsonOf(response)).toMatchObject({ code: 'INVALID_NAME' });
			}
			expect((await rowOf(person.id))?.name).toBe('Test Person');
			const accepted = await callHandler(t, '/update-user', {
				cookie: person.cookie,
				body: { name: 'Ada' }
			});
			expect(accepted.status).toBe(200);
			expect((await rowOf(person.id))?.name).toBe('Ada');
		});
	});
});
