import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listAuditActions, listAuditEntries, recordAudit } from './queries/audit';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

describe('the audit log for the admin', () => {
	let database: TestDatabase;
	let ada: typeof schema.user.$inferSelect;
	let ben: typeof schema.user.$inferSelect;
	let counter = 0;

	beforeAll(async () => {
		database = await createTestDatabase();
		const rows = await database.db
			.insert(schema.user)
			.values([
				{ name: 'Ada Admin', email: 'ada@example.org', emailVerified: true, role: 'admin' },
				{ name: '', email: 'ben.member@example.org', emailVerified: true }
			])
			.returning();
		[ada, ben] = rows as [typeof ada, typeof ben];
	});
	afterAll(() => database.drop());

	/** An address that only one test uses, as the entity of its entries. */
	const unique = () => `zq${Date.now().toString(36)}${++counter}`;

	async function write(action: string, entityId: string, actorId: string | null = ada.id) {
		await recordAudit(database.db, { actorId, action, entityType: 'test', entityId });
	}

	const ids = (page: { items: { entityId: string | null }[] }) =>
		page.items.map((item) => item.entityId);

	describe('the pages', () => {
		it('run newest first with a cursor, cover every entry once and end with no cursor', async () => {
			const tag = unique();
			for (let index = 0; index < 7; index += 1) await write('test.page', `${tag}-${index}`);
			const expected = [6, 5, 4, 3, 2, 1, 0].map((index) => `${tag}-${index}`);

			const seen: (string | null)[] = [];
			let cursor: string | undefined;
			let pages = 0;
			do {
				const page = await listAuditEntries(database.db, {
					action: 'test.page',
					limit: 3,
					cursor
				});
				seen.push(...ids(page));
				cursor = page.nextCursor ?? undefined;
				pages += 1;
			} while (cursor !== undefined);

			expect(seen.filter((id) => id?.startsWith(tag))).toEqual(expected);
			expect(pages).toBeGreaterThanOrEqual(3);
		});

		it('stay stable while entries are added at the top', async () => {
			const tag = unique();
			for (let index = 0; index < 4; index += 1) await write('test.stable', `${tag}-${index}`);

			const first = await listAuditEntries(database.db, { action: 'test.stable', limit: 2 });
			await write('test.stable', `${tag}-new1`);
			await write('test.stable', `${tag}-new2`);
			const second = await listAuditEntries(database.db, {
				action: 'test.stable',
				limit: 2,
				cursor: first.nextCursor ?? undefined
			});

			expect(ids(first)).toEqual([`${tag}-3`, `${tag}-2`]);
			expect(ids(second)).toEqual([`${tag}-1`, `${tag}-0`]);
		});

		it('have no next page when the last page is exactly full', async () => {
			await write('test.exact', 'a');
			await write('test.exact', 'b');
			const page = await listAuditEntries(database.db, { action: 'test.exact', limit: 2 });
			expect(page.items).toHaveLength(2);
			expect(page.nextCursor).toBeNull();
		});

		it('give the first page for a cursor that is not an identifier', async () => {
			const first = await listAuditEntries(database.db, { limit: 2 });
			const odd = await listAuditEntries(database.db, {
				limit: 2,
				cursor: "x'; drop table audit_log"
			});
			expect(ids(odd)).toEqual(ids(first));
		});
	});

	describe('the filters', () => {
		it('find the entries of one action, exactly', async () => {
			const tag = unique();
			await write('test.exact_a', tag);
			await write('test.exact_a_more', tag);
			const page = await listAuditEntries(database.db, { action: 'test.exact_a' });
			expect(page.items.map((item) => item.action)).toEqual(['test.exact_a']);
			// An action is not a pattern.
			const wild = await listAuditEntries(database.db, { action: 'test.%' });
			expect(wild.items).toEqual([]);
		});

		it('find the entries of an actor by part of the address or the name, in any case', async () => {
			const tag = unique();
			await write('test.actor', `${tag}-ada`, ada.id);
			await write('test.actor', `${tag}-ben`, ben.id);
			await write('test.actor', `${tag}-system`, null);

			const byName = await listAuditEntries(database.db, {
				action: 'test.actor',
				actor: ' ADA adm'
			});
			expect(ids(byName)).toEqual([`${tag}-ada`]);
			const byAddress = await listAuditEntries(database.db, {
				action: 'test.actor',
				actor: 'BEN.MEMBER@'
			});
			expect(ids(byAddress)).toEqual([`${tag}-ben`]);
			const everyone = await listAuditEntries(database.db, {
				action: 'test.actor',
				actor: '@example.org'
			});
			expect(ids(everyone)).toEqual([`${tag}-ben`, `${tag}-ada`]);
		});

		it('take % and _ in an actor literally', async () => {
			const tag = unique();
			await write('test.like', tag, ada.id);
			const wild = await listAuditEntries(database.db, { action: 'test.like', actor: '%' });
			expect(wild.items).toEqual([]);
			const single = await listAuditEntries(database.db, { action: 'test.like', actor: 'a_a@' });
			expect(single.items).toEqual([]);
		});

		it('do not read the text as SQL', async () => {
			const page = await listAuditEntries(database.db, { actor: "'; drop table audit_log; --" });
			expect(page.items).toEqual([]);
			expect((await listAuditEntries(database.db, {})).items.length).toBeGreaterThan(0);
		});

		describe('the dates', () => {
			async function entryAt(action: string, at: string): Promise<void> {
				await database.db.insert(schema.auditLog).values({
					actorId: ada.id,
					action,
					detail: { schema_version: 1 },
					createdAt: new Date(at)
				});
			}

			it('are days in the time zone of the reader, both ends included', async () => {
				// Berlin is one hour ahead of UTC in March, before the clocks change.
				await entryAt('test.days', '2026-03-01T22:30:00Z'); // 23:30 on the 1st in Berlin
				await entryAt('test.days', '2026-03-01T23:30:00Z'); // 00:30 on the 2nd in Berlin
				await entryAt('test.days', '2026-03-02T22:30:00Z'); // 23:30 on the 2nd in Berlin
				await entryAt('test.days', '2026-03-02T23:30:00Z'); // 00:30 on the 3rd in Berlin

				const at = async (timeZone: string) =>
					(
						await listAuditEntries(database.db, {
							action: 'test.days',
							from: '2026-03-02',
							to: '2026-03-02',
							timeZone
						})
					).items.map((item) => item.createdAt.toISOString());

				expect(await at('Europe/Berlin')).toEqual([
					'2026-03-02T22:30:00.000Z',
					'2026-03-01T23:30:00.000Z'
				]);
				// The same day starts and ends at other instants elsewhere.
				expect(await at('UTC')).toEqual(['2026-03-02T23:30:00.000Z', '2026-03-02T22:30:00.000Z']);
				expect(await at('Asia/Tokyo')).toEqual([
					'2026-03-01T23:30:00.000Z',
					'2026-03-01T22:30:00.000Z'
				]);
			});

			it('can be open at one end', async () => {
				await entryAt('test.open', '2025-01-10T12:00:00Z');
				await entryAt('test.open', '2025-01-20T12:00:00Z');
				const from = await listAuditEntries(database.db, {
					action: 'test.open',
					from: '2025-01-15'
				});
				expect(from.items.map((item) => item.createdAt.toISOString())).toEqual([
					'2025-01-20T12:00:00.000Z'
				]);
				const to = await listAuditEntries(database.db, { action: 'test.open', to: '2025-01-15' });
				expect(to.items.map((item) => item.createdAt.toISOString())).toEqual([
					'2025-01-10T12:00:00.000Z'
				]);
			});

			it('ignore a value that is not a date', async () => {
				await entryAt('test.bad_date', '2025-06-01T12:00:00Z');
				for (const value of ['2026-02-31', 'yesterday', '2026-13-01', "2026-01-01'; --", '']) {
					const page = await listAuditEntries(database.db, {
						action: 'test.bad_date',
						from: value,
						to: value
					});
					expect(page.items).toHaveLength(1);
				}
			});

			it('combine with the other filters', async () => {
				await entryAt('test.combined', '2025-02-10T12:00:00Z');
				const page = await listAuditEntries(database.db, {
					action: 'test.combined',
					actor: 'ada',
					from: '2025-02-10',
					to: '2025-02-10'
				});
				expect(page.items).toHaveLength(1);
				const other = await listAuditEntries(database.db, {
					action: 'test.combined',
					actor: 'ben',
					from: '2025-02-10',
					to: '2025-02-10'
				});
				expect(other.items).toEqual([]);
			});
		});
	});

	describe('the entries', () => {
		it('name the actor, and have none for the system', async () => {
			const tag = unique();
			await write('test.names', `${tag}-ada`, ada.id);
			await write('test.names', `${tag}-system`, null);
			const { items } = await listAuditEntries(database.db, { action: 'test.names' });
			expect(items.find((item) => item.entityId === `${tag}-ada`)?.actor).toEqual({
				id: ada.id,
				name: 'Ada Admin',
				email: 'ada@example.org'
			});
			expect(items.find((item) => item.entityId === `${tag}-system`)?.actor).toBeNull();
		});

		it('have no actor once the account of the actor is gone', async () => {
			const tag = unique();
			const [gone] = await database.db
				.insert(schema.user)
				.values({ name: 'Gone', email: `${tag}@example.org`, emailVerified: true })
				.returning();
			if (!gone) throw new Error('the user was not inserted');
			await write('test.gone', tag, gone.id);
			await database.db.delete(schema.user).where(eq(schema.user.id, gone.id));
			const { items } = await listAuditEntries(database.db, { action: 'test.gone' });
			expect(items[0]?.actor).toBeNull();
		});

		it('carry the detail as stored, and never the hash of an address', async () => {
			await recordAudit(database.db, {
				actorId: ada.id,
				action: 'test.detail',
				detail: { role: 'member' },
				ipHash: 'a'.repeat(64)
			});
			const { items } = await listAuditEntries(database.db, { action: 'test.detail' });
			expect(items[0]?.detail).toEqual({ role: 'member', schema_version: 1 });
			expect(JSON.stringify(items)).not.toContain('aaaaaaaa');
			expect(Object.keys(items[0] ?? {})).not.toContain('ipHash');
		});
	});

	describe('the list of actions', () => {
		it('holds each action that exists once, in alphabetical order', async () => {
			await write('test.listed_b', 'x');
			await write('test.listed_b', 'y');
			await write('test.listed_a', 'z');
			const actions = await listAuditActions(database.db);
			expect(actions.filter((action) => action.startsWith('test.listed_'))).toEqual([
				'test.listed_a',
				'test.listed_b'
			]);
			expect(actions).toEqual([...actions].sort());
			expect(new Set(actions).size).toBe(actions.length);
		});
	});
});

describe('the audit log for the command line', () => {
	let database: TestDatabase;

	beforeAll(async () => {
		database = await createTestDatabase();
		const at = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000);
		for (const [action, hoursAgo] of [
			['cli.admin.invite', 5],
			['cli.user.sign_out', 3],
			['auth.sign_in.code', 2],
			['auth.sign_in.passkey', 1],
			['clx.other', 1],
			['cli_underscore', 1]
		] as const) {
			await database.db.insert(schema.auditLog).values({
				action,
				detail: { schema_version: 1 },
				createdAt: at(hoursAgo)
			});
		}
	});
	afterAll(() => database.drop());

	const actions = async (filter: Parameters<typeof listAuditEntries>[1]) =>
		(await listAuditEntries(database.db, filter)).items.map((item) => item.action).sort();

	it('can be limited to the actions that begin with a text', async () => {
		expect(await actions({ actionPrefix: 'cli.' })).toEqual([
			'cli.admin.invite',
			'cli.user.sign_out'
		]);
		expect(await actions({ actionPrefix: 'auth.sign_in' })).toEqual([
			'auth.sign_in.code',
			'auth.sign_in.passkey'
		]);
		expect(await actions({ actionPrefix: 'cli.user.sign_out' })).toEqual(['cli.user.sign_out']);
		expect(await actions({ actionPrefix: 'nothing.' })).toEqual([]);
	});

	it('takes the wildcards of a pattern literally', async () => {
		expect(await actions({ actionPrefix: 'cli_' })).toEqual(['cli_underscore']);
		expect(await actions({ actionPrefix: '%' })).toEqual([]);
		expect(await actions({ actionPrefix: 'cl_.' })).toEqual([]);
	});

	it('can be limited to the entries since a moment, that moment included', async () => {
		const since = (hours: number) => new Date(Date.now() - hours * 60 * 60 * 1000 - 60_000);
		expect(await actions({ since: since(2) })).toEqual(
			['auth.sign_in.code', 'auth.sign_in.passkey', 'clx.other', 'cli_underscore'].sort()
		);
		expect(await actions({ since: since(1) })).toHaveLength(3);
		expect(await actions({ since: new Date(Date.now() + 60_000) })).toEqual([]);
		expect(await actions({ since: since(2), actionPrefix: 'auth.' })).toEqual([
			'auth.sign_in.code',
			'auth.sign_in.passkey'
		]);
	});
});
