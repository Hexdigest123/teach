import { isHttpError, isRedirect } from '@sveltejs/kit';
import { recordAudit, schema } from '@teach/db';
import { createTestDatabase, type TestDatabase } from '@teach/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { load as routeLoad } from '../../../routes/admin/audit/+page.server.ts';
import { accessFor } from '../auth/access.ts';
import type { GuardEvent } from '../auth/guard.ts';
import type { SessionUser } from '../auth/types.ts';
import { loadAudit } from './audit.ts';
import * as routeModule from '../../../routes/admin/audit/+page.server.ts';

describe('the audit log of the admin', () => {
	let database: TestDatabase;
	let adaId: string;
	let admin: SessionUser;
	let member: SessionUser;
	let counter = 0;

	beforeAll(async () => {
		database = await createTestDatabase();
		const [ada, mia] = await database.db
			.insert(schema.user)
			.values([
				{ name: 'Ada Admin', email: 'ada@example.org', emailVerified: true, role: 'admin' },
				{ name: '', email: 'mia@example.org', emailVerified: true }
			])
			.returning();
		if (!ada || !mia) throw new Error('the users were not inserted');
		adaId = ada.id;
		admin = {
			id: ada.id,
			email: ada.email,
			name: 'Ada Admin',
			role: 'admin',
			locale: 'de',
			timeZone: 'Europe/Berlin'
		};
		member = { ...admin, id: mia.id, email: mia.email, name: '', role: 'member' };
	});
	afterAll(() => database.drop());

	const unique = () => `zq${Date.now().toString(36)}${++counter}`;

	function eventFor(user: SessionUser | null, search = ''): GuardEvent {
		return {
			locals: { theme: 'system', user, session: null },
			url: new URL(`http://localhost/admin/audit${search}`),
			request: new Request(`http://localhost/admin/audit${search}`),
			isDataRequest: false
		};
	}

	const load = (user: SessionUser | null, search = '') =>
		loadAudit({ db: database.db }, eventFor(user, search));

	async function thrownBy(run: () => Promise<unknown>): Promise<unknown> {
		try {
			await run();
		} catch (thrown) {
			return thrown;
		}
		throw new Error('expected the call to be refused');
	}

	describe('who may read it', () => {
		it('is for admins in the list of routes', () => {
			expect(accessFor('/admin/audit')).toBe('admin');
		});

		it('sends a person who is not signed in to the sign-in page', async () => {
			const thrown = await thrownBy(() => load(null));
			expect(isRedirect(thrown) && thrown.location).toMatch(/^\/sign-in/);
		});

		it('refuses a member with 403', async () => {
			const thrown = await thrownBy(() => load(member));
			expect(isHttpError(thrown) && thrown.status).toBe(403);
		});

		it('does the same through the route, where the database is not injected', async () => {
			const asMember = await thrownBy(async () => routeLoad(eventFor(member) as never));
			expect(isHttpError(asMember) && asMember.status).toBe(403);
			const asNobody = await thrownBy(async () => routeLoad(eventFor(null) as never));
			expect(isRedirect(asNobody)).toBe(true);
		});

		it('lets an admin read it', async () => {
			expect(await load(admin)).toMatchObject({ entries: expect.any(Array) as unknown });
		});

		it('offers nothing that changes an entry: the route has no actions', () => {
			expect(Object.keys(routeModule)).toEqual(['load']);
		});
	});

	describe('the table', () => {
		it('lists entries newest first with the actor, the entity and the lines of the detail', async () => {
			const tag = unique();
			await recordAudit(database.db, {
				actorId: adaId,
				action: 'test.list',
				entityType: 'invitation',
				entityId: `${tag}-1`,
				detail: { role: 'member' }
			});
			await recordAudit(database.db, {
				actorId: null,
				action: 'test.list',
				entityType: 'invitation',
				entityId: `${tag}-2`
			});

			const { entries } = await load(admin, '?action=test.list');

			expect(entries.map((entry) => entry.entityId)).toEqual([`${tag}-2`, `${tag}-1`]);
			expect(entries[0]).toMatchObject({ actor: null, entityType: 'invitation', detail: [] });
			expect(entries[1]).toMatchObject({
				actor: { name: 'Ada Admin', email: 'ada@example.org' },
				detail: [{ key: 'role', value: 'member' }]
			});
			expect(entries[1]?.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
		});

		it('shows the address of an actor who has no name yet, and no name', async () => {
			await recordAudit(database.db, { actorId: member.id, action: 'test.nameless' });
			const { entries } = await load(admin, '?action=test.nameless');
			expect(entries[0]?.actor).toEqual({ name: null, email: 'mia@example.org' });
		});

		it('hides every token, secret, code and hash in the detail, even if one is present', async () => {
			const token = 'k3QpZ0vXy9mW2rT8uB5nA1cD4eF7gH6jL-sN_oIxMwE';
			await recordAudit(database.db, {
				actorId: adaId,
				action: 'test.secret',
				detail: {
					token,
					token_hash: 'a'.repeat(64),
					secret: 'hunter2',
					code: '123456',
					nested: { hash: 'b'.repeat(64), otp: '654321', keep: 'visible' },
					note: token,
					role: 'member'
				},
				ipHash: 'c'.repeat(64)
			});

			const result = await load(admin, '?action=test.secret');
			const text = JSON.stringify(result);

			for (const secret of [
				token,
				'aaaaaaaa',
				'hunter2',
				'123456',
				'bbbbbbbb',
				'654321',
				'cccccccc'
			]) {
				expect(text).not.toContain(secret);
			}
			const lines = result.entries[0]?.detail ?? [];
			expect(lines).toEqual(
				expect.arrayContaining([
					{ key: 'token', value: '[hidden]' },
					{ key: 'note', value: '[hidden]' },
					{ key: 'role', value: 'member' }
				])
			);
			// PostgreSQL keeps the keys of an object in an order of its own.
			const nested = lines.find((line) => line.key === 'nested');
			expect(JSON.parse(nested?.value ?? 'null')).toEqual({
				hash: '[hidden]',
				otp: '[hidden]',
				keep: 'visible'
			});
		});

		it('sends the detail as plain text, so that the page escapes it', async () => {
			const markup = '<img src=x onerror=alert(1)> & "quotes"';
			await recordAudit(database.db, {
				actorId: adaId,
				action: 'test.markup',
				detail: { note: markup }
			});
			const { entries } = await load(admin, '?action=test.markup');
			expect(entries[0]?.detail).toEqual([{ key: 'note', value: markup }]);
		});

		it('never carries the hash of an address, and never the raw detail', async () => {
			await recordAudit(database.db, {
				actorId: adaId,
				action: 'test.raw',
				detail: { role: 'member' },
				ipHash: 'd'.repeat(64)
			});
			const { entries } = await load(admin, '?action=test.raw');
			expect(JSON.stringify(entries)).not.toContain('dddddddd');
			expect(Object.keys(entries[0] ?? {}).sort()).toEqual([
				'action',
				'actor',
				'at',
				'detail',
				'entityId',
				'entityType',
				'id'
			]);
		});
	});

	describe('the filters', () => {
		it('read the action, the actor and the days from the address bar', async () => {
			await recordAudit(database.db, { actorId: adaId, action: 'test.filtered', entityId: 'f1' });
			await recordAudit(database.db, {
				actorId: member.id,
				action: 'test.filtered',
				entityId: 'f2'
			});

			const byActor = await load(admin, '?action=test.filtered&actor=ADA');
			expect(byActor.entries.map((entry) => entry.entityId)).toEqual(['f1']);
			expect(byActor.table.filters).toMatchObject({ action: 'test.filtered', actor: 'ADA' });

			// The days count in the time zone of the admin, which is not the one of UTC for an hour of every day.
			const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(
				new Date()
			);
			const inRange = await load(admin, `?action=test.filtered&from=${today}&to=${today}`);
			expect(inRange.entries.length).toBe(2);
			const past = await load(admin, '?action=test.filtered&to=2001-01-01');
			expect(past.entries).toEqual([]);
		});

		it('count the days in the time zone of the admin', async () => {
			// 23:30 UTC on 1 March is 00:30 on 2 March in Berlin.
			await database.db.insert(schema.auditLog).values({
				actorId: adaId,
				action: 'test.berlin',
				detail: { schema_version: 1 },
				createdAt: new Date('2026-03-01T23:30:00Z')
			});
			const berlin = await load(admin, '?action=test.berlin&from=2026-03-02&to=2026-03-02');
			expect(berlin.entries).toHaveLength(1);
			const utc = await load(
				{ ...admin, timeZone: 'UTC' },
				'?action=test.berlin&from=2026-03-02&to=2026-03-02'
			);
			expect(utc.entries).toEqual([]);
			expect(berlin.timeZone).toBe('Europe/Berlin');
		});

		it('fall back to UTC for a time zone that does not exist', async () => {
			const result = await load({ ...admin, timeZone: 'Mars/Olympus' }, '?from=2026-03-02');
			expect(result.timeZone).toBe('UTC');
		});

		it('drop a date, a cursor and an action that are not valid, and the form shows it', async () => {
			const result = await load(
				admin,
				`?from=yesterday&to=2026-02-31&page=1'%3B--&sort=detail%3Bdrop&size=9999&action=${'x'.repeat(500)}`
			);
			expect(result.table.filters.from).toBe('');
			expect(result.table.filters.action).toHaveLength(100);
			expect(result.table.page).toBe(1);
			expect(result.table.sort).toBe('-time');
			expect(result.table.pageSize).toBe(25);
			expect(result.failed).toBe(false);
		});

		it('list the actions that exist, once each', async () => {
			const { actions } = await load(admin);
			expect(actions).toEqual(expect.arrayContaining(['test.list', 'test.secret']));
			expect(new Set(actions).size).toBe(actions.length);
			expect(actions).toEqual([...actions].sort());
		});

		it('page by number, and keep a page that is too far on the last one', async () => {
			for (let index = 0; index < 52; index += 1) {
				await recordAudit(database.db, {
					actorId: adaId,
					action: 'test.paging',
					entityId: String(index)
				});
			}
			const first = await load(admin, '?action=test.paging&size=50');
			expect(first.entries).toHaveLength(50);
			expect(first.table).toMatchObject({ total: 52, page: 1, pageSize: 50 });

			const second = await load(admin, '?action=test.paging&size=50&page=2');
			expect(second.entries.map((entry) => entry.entityId)).toEqual(['1', '0']);
			const far = await load(admin, '?action=test.paging&size=50&page=40');
			expect(far.table.page).toBe(2);
			expect(far.entries).toHaveLength(2);
		});

		it('order and search as the address says', async () => {
			const oldest = await load(admin, '?action=test.paging&sort=time&size=10');
			expect(oldest.entries[0]?.entityId).toBe('0');
			expect(oldest.table.sort).toBe('time');
			const found = await load(admin, '?q=test.paging&size=10');
			expect(found.table.total).toBe(52);
		});
	});
});
