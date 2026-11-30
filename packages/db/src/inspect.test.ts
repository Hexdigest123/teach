import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { countTables, databaseContents, serverMajorVersion } from './inspect';
import { createTestDatabase, type TestDatabase } from './testing';

describe('looking into a database', () => {
	let database: TestDatabase;

	beforeAll(async () => {
		database = await createTestDatabase({ migrate: false });
	});
	afterAll(() => database.drop());

	it('knows the major version of the server', async () => {
		expect(await serverMajorVersion(database.db)).toBeGreaterThanOrEqual(18);
	});

	it('finds nothing in a database that was just made', async () => {
		expect(await databaseContents(database.db)).toEqual({ relations: [], schemas: [] });
	});

	it('finds a table in the public schema', async () => {
		await database.db.execute(sql`create table stray (id int)`);
		expect((await databaseContents(database.db)).relations).toEqual(['public.stray']);
		await database.db.execute(sql`drop table stray`);
	});

	it('finds a view, a sequence, and a schema of its own, even when the schema is empty', async () => {
		await database.db.execute(sql`create sequence counter`);
		await database.db.execute(sql`create view seen as select 1 as one`);
		await database.db.execute(sql`create schema other`);
		const contents = await databaseContents(database.db);
		expect(contents.relations).toEqual(['public.counter', 'public.seen']);
		expect(contents.schemas).toEqual(['other']);
		await database.db.execute(sql`drop view seen`);
		await database.db.execute(sql`drop sequence counter`);
		await database.db.execute(sql`drop schema other`);
		expect(await databaseContents(database.db)).toEqual({ relations: [], schemas: [] });
	});

	it('counts tables, and not views or sequences', async () => {
		expect(await countTables(database.db)).toBe(0);
		await database.db.execute(sql`create table counted (id int)`);
		await database.db.execute(sql`create view counted_view as select 1 as one`);
		await database.db.execute(sql`create sequence counted_sequence`);
		expect(await countTables(database.db)).toBe(1);
		await database.db.execute(sql`drop view counted_view`);
		await database.db.execute(sql`drop sequence counted_sequence`);
		await database.db.execute(sql`drop table counted`);
		const migrated = await createTestDatabase();
		try {
			// The tables of the app and the table of the migrations, and no index or sequence.
			const listed = await migrated.pool.query<{ total: string }>(
				"select count(*) as total from pg_tables where schemaname in ('public', 'drizzle')"
			);
			expect(await countTables(migrated.db)).toBe(Number(listed.rows[0]?.total));
			expect(await countTables(migrated.db)).toBeGreaterThanOrEqual(6);
		} finally {
			await migrated.drop();
		}
	});

	it('finds the tables and the schema of the migrations in a migrated database', async () => {
		const migrated = await createTestDatabase();
		try {
			const contents = await databaseContents(migrated.db);
			expect(contents.relations).toEqual(
				expect.arrayContaining(['public.user', 'public.audit_log', 'drizzle.__drizzle_migrations'])
			);
			expect(contents.schemas).toEqual(['drizzle']);
		} finally {
			await migrated.drop();
		}
	});
});
