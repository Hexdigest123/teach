import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { createDb } from './client';
import {
	dropE2eDatabase,
	e2eDatabaseFor,
	keepE2eDatabase,
	prepareE2eDatabase,
	staleAfterMs
} from './e2e-database';
import { createTestDatabase, type TestDatabase } from './testing';

describe('the names of the databases of the browser tests', () => {
	const development = 'postgres://teach:teach@localhost:5432/teach';

	it('are the development database and the port', () => {
		expect(e2eDatabaseFor(development, 4190)).toEqual({
			name: 'teach_e2e_4190',
			url: 'postgres://teach:teach@localhost:5432/teach_e2e_4190',
			baseUrl: development
		});
	});

	it('are the same when derived from the database of a run', () => {
		const first = e2eDatabaseFor(development, 4190);
		expect(e2eDatabaseFor(first.url, 4190)).toEqual(first);
	});

	it('refuse a port that is not one and a name that needs quoting', () => {
		expect(() => e2eDatabaseFor(development, 0)).toThrow(RangeError);
		expect(() => e2eDatabaseFor(development, 4190.5)).toThrow(RangeError);
		expect(() => e2eDatabaseFor('postgres://u:p@localhost/Teach-Dev', 4190)).toThrow(RangeError);
		expect(() => e2eDatabaseFor('postgres://u:p@localhost/a"b', 4190)).toThrow(RangeError);
	});
});

describe('the database of a run', () => {
	// A throwaway database plays the development database, so that the prefix of the databases
	// that these tests make belongs to it alone.
	let base: TestDatabase;
	const port = 4190;
	const minutes = 60_000;

	beforeAll(async () => {
		base = await createTestDatabase({ migrate: false });
	});
	afterAll(async () => {
		for (const name of await databasesLike(`${nameOf(base.url)}_e2e_%`)) await dropByName(name);
		await base.drop();
	});

	function nameOf(url: string): string {
		return new URL(url).pathname.slice(1);
	}

	async function admin<T>(run: (client: Client) => Promise<T>): Promise<T> {
		const client = new Client({ connectionString: base.url });
		await client.connect();
		try {
			return await run(client);
		} finally {
			await client.end();
		}
	}

	async function databasesLike(pattern: string): Promise<string[]> {
		return admin(async (client) => {
			const { rows } = await client.query<{ datname: string }>(
				'select datname from pg_database where datname like $1 order by datname',
				[pattern.replaceAll('_', '\\_')]
			);
			return rows.map((row) => row.datname);
		});
	}

	async function dropByName(name: string): Promise<void> {
		await admin((client) => client.query(`drop database if exists "${name}" with (force)`));
	}

	/** A database that looks like the leftover of a run on `otherPort` that began at `created`. */
	async function leftover(otherPort: number, comment: string | null): Promise<string> {
		const { name } = e2eDatabaseFor(base.url, otherPort);
		await admin(async (client) => {
			await client.query(`create database "${name}"`);
			if (comment !== null) await client.query(`comment on database "${name}" is '${comment}'`);
		});
		return name;
	}

	const created = (at: Date) => `teach-e2e created=${at.toISOString()}`;

	it('is created empty and migrated, and dropped with the connections that are left', async () => {
		const prepared = await prepareE2eDatabase(base.url, port);
		expect(prepared.name).toBe(`${nameOf(base.url)}_e2e_${port}`);

		const handle = createDb(prepared.url);
		try {
			const tables = await handle.pool.query<{ table_name: string }>(
				"select table_name from information_schema.tables where table_schema = 'public'"
			);
			expect(tables.rows.map((row) => row.table_name)).toEqual(
				expect.arrayContaining(['user', 'invitation', 'audit_log'])
			);
			const users = await handle.pool.query<{ count: string }>('select count(*) from "user"');
			expect(users.rows[0]?.count).toBe('0');
			const migrations = await handle.pool.query<{ count: string }>(
				'select count(*) from drizzle.__drizzle_migrations'
			);
			expect(Number(migrations.rows[0]?.count)).toBeGreaterThan(0);

			// A connection is still open, as the server's pool is when the run is over.
			await dropE2eDatabase(base.url, port);
		} finally {
			await handle.close().catch(() => undefined);
		}
		expect(await databasesLike(prepared.name)).toEqual([]);
		// Dropping what is not there is no error.
		await dropE2eDatabase(base.url, port);
	});

	it('replaces a database of its own name that nobody is using, and refuses one in use', async () => {
		const first = await prepareE2eDatabase(base.url, port);
		expect(first.othersActive).toBe(false);
		const used = createDb(first.url);
		try {
			await used.pool.query('select 1');
			await expect(prepareE2eDatabase(base.url, port)).rejects.toThrow(/in use/);
		} finally {
			await used.close();
		}
		const second = await prepareE2eDatabase(base.url, port);
		const handle = createDb(second.url);
		try {
			const users = await handle.pool.query<{ count: string }>('select count(*) from "user"');
			expect(users.rows[0]?.count).toBe('0');
		} finally {
			await handle.close();
		}
		await dropE2eDatabase(base.url, port);
	});

	it('drops the leftovers that carry the marker, are old and have no connection, and only those', async () => {
		const now = new Date();
		const old = new Date(now.getTime() - staleAfterMs - minutes);
		const recent = new Date(now.getTime() - minutes);

		const stale = await leftover(5001, created(old));
		const inUse = await leftover(5002, created(old));
		const young = await leftover(5003, created(recent));
		const kept = await leftover(5004, 'teach-e2e kept');
		const foreign = await leftover(5005, null);
		const other = await leftover(5006, 'made by somebody else');

		const connection = new Client({ connectionString: e2eDatabaseFor(base.url, 5002).url });
		await connection.connect();
		try {
			const prepared = await prepareE2eDatabase(base.url, port, { now });
			expect(prepared.dropped).toEqual([stale]);
			// One of the others has a connection.
			expect(prepared.othersActive).toBe(true);

			const remaining = await databasesLike(`${nameOf(base.url)}_e2e_%`);
			expect(remaining).toEqual([inUse, young, kept, foreign, other, prepared.name].sort());
			// The development database itself is untouched.
			expect(await databasesLike(nameOf(base.url))).toEqual([nameOf(base.url)]);
		} finally {
			await connection.end();
			for (const name of await databasesLike(`${nameOf(base.url)}_e2e_%`)) await dropByName(name);
		}
	});

	it('marks a database that is kept, and a later run does not drop it as a leftover', async () => {
		const prepared = await prepareE2eDatabase(base.url, 5010);
		await keepE2eDatabase(base.url, 5010);
		const comment = await admin(async (client) => {
			const { rows } = await client.query<{ comment: string }>(
				"select shobj_description(oid, 'pg_database') as comment from pg_database where datname = $1",
				[prepared.name]
			);
			return rows[0]?.comment;
		});
		expect(comment).toBe('teach-e2e kept');

		const much = new Date(Date.now() + 24 * 60 * minutes);
		const later = await prepareE2eDatabase(base.url, 5011, { now: much });
		expect(later.dropped).toEqual([]);
		expect(await databasesLike(prepared.name)).toEqual([prepared.name]);
		await dropByName(prepared.name);
		await dropE2eDatabase(base.url, 5011);
	});
});
