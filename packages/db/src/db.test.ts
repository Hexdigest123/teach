import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { generateDrizzleJson, generateMigration } from 'drizzle-kit/api';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ping } from './client';
import { migrationsFolder, runMigrations } from './migrate';
import { recordAudit } from './queries/audit';
import { getLatestPolicy, insertPolicy } from './queries/policy';
import * as schema from './schema';
import { createTestDatabase, type TestDatabase } from './testing';

/** The name of the constraint a failed statement violated, if any. */
function violatedConstraint(error: unknown): string | undefined {
	for (let current = error; current instanceof Error; current = current.cause) {
		if ('constraint' in current && typeof current.constraint === 'string') {
			return current.constraint;
		}
	}
	return undefined;
}

async function constraintViolatedBy(statement: Promise<unknown>): Promise<string | undefined> {
	try {
		await statement;
	} catch (error) {
		return violatedConstraint(error);
	}
	throw new Error('expected the statement to fail');
}

describe('migrations', () => {
	let empty: TestDatabase;

	beforeAll(async () => {
		empty = await createTestDatabase({ migrate: false });
	});
	afterAll(() => empty.drop());

	async function publicTables(): Promise<string[]> {
		const result = await empty.db.execute<{ table_name: string }>(
			sql`select table_name from information_schema.tables where table_schema = 'public' order by table_name`
		);
		return result.rows.map((row) => row.table_name);
	}

	it('run on an empty database', async () => {
		expect(await publicTables()).toEqual([]);
		await runMigrations(empty.db);
		expect(await publicTables()).toEqual(['audit_log', 'policy']);
	});

	it('change nothing when applied a second time', async () => {
		const applied = () =>
			empty.db.execute<{ count: number }>(
				sql`select count(*)::int as count from drizzle.__drizzle_migrations`
			);
		const before = (await applied()).rows[0]?.count;
		await runMigrations(empty.db);
		expect((await applied()).rows[0]?.count).toBe(before);
		expect(before).toBeGreaterThan(0);
	});

	it('cover every change to the schema in code', async () => {
		const snapshots = readdirSync(join(migrationsFolder, 'meta'))
			.filter((name) => name.endsWith('_snapshot.json'))
			.sort();
		const latest = snapshots.at(-1);
		if (latest === undefined) throw new Error('no migration snapshot found');
		// drizzle-kit's snapshot types need packages it does not install, so they
		// do not resolve. The snapshots are opaque here anyway.
		const previous = JSON.parse(readFileSync(join(migrationsFolder, 'meta', latest), 'utf8')) as {
			id: string;
		};
		const current: unknown = generateDrizzleJson(schema, previous.id);
		// Statements here mean a schema change without `bun run generate`.
		expect(await generateMigration(previous, current)).toEqual([]);
	});
});

describe('tables', () => {
	let database: TestDatabase;

	beforeAll(async () => {
		database = await createTestDatabase();
	});
	afterAll(() => database.drop());

	it('answers a ping', async () => {
		await expect(ping(database.db)).resolves.toBeUndefined();
	});

	describe('policy', () => {
		it('returns the highest version as the latest', async () => {
			expect(await getLatestPolicy(database.db)).toBeUndefined();
			await insertPolicy(database.db, { version: 1, params: { schema_version: 1 } });
			await insertPolicy(database.db, {
				version: 2,
				params: { schema_version: 1, mastery_checks: 3 },
				note: 'second'
			});

			const latest = await getLatestPolicy(database.db);
			expect(latest).toMatchObject({
				version: 2,
				params: { schema_version: 1, mastery_checks: 3 },
				note: 'second'
			});
			expect(latest?.createdAt).toBeInstanceOf(Date);
		});

		it('refuses a second row for an existing version', async () => {
			const insert = insertPolicy(database.db, { version: 1, params: { schema_version: 2 } });
			expect(await constraintViolatedBy(insert)).toBe('policy_pkey');
		});

		it('refuses a version below 1', async () => {
			const insert = insertPolicy(database.db, { version: 0, params: { schema_version: 1 } });
			expect(await constraintViolatedBy(insert)).toBe('policy_version_positive');
		});

		it.each([
			['no schema_version', '{}'],
			['a schema_version that is not a number', '{"schema_version": "1"}'],
			['a payload that is not an object', '[]']
		])('refuses params with %s', async (_, params) => {
			const insert = database.db.execute(
				sql`insert into policy (version, params) values (3, ${params}::jsonb)`
			);
			expect(await constraintViolatedBy(insert)).toBe('policy_params_schema_version');
		});
	});

	describe('audit_log', () => {
		it('appends an entry with a time-ordered id and a timestamp', async () => {
			const started = Date.now();
			await recordAudit(database.db, {
				actorId: null,
				action: 'policy.create',
				entityType: 'policy',
				entityId: '1',
				detail: { note: 'first' }
			});

			const rows = await database.db.select().from(schema.auditLog);
			expect(rows).toHaveLength(1);
			expect(rows[0]).toMatchObject({
				actorId: null,
				action: 'policy.create',
				entityType: 'policy',
				entityId: '1',
				detail: { schema_version: 1, note: 'first' },
				ipHash: null
			});
			// The third group of a version 7 UUID starts with 7.
			expect(rows[0]?.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-/);
			expect(Math.abs((rows[0]?.createdAt.getTime() ?? 0) - started)).toBeLessThan(60_000);
		});

		it('takes part in a transaction', async () => {
			const rollback = new Error('rollback');
			const transaction = database.db.transaction(async (tx) => {
				await recordAudit(tx, { actorId: null, action: 'test.rolled_back' });
				throw rollback;
			});
			await expect(transaction).rejects.toBe(rollback);

			const rows = await database.db.select().from(schema.auditLog);
			expect(rows.map((row) => row.action)).not.toContain('test.rolled_back');
		});

		it('refuses a detail without a numeric schema_version', async () => {
			const insert = database.db.execute(
				sql`insert into audit_log (action, detail) values ('test.raw', '{}')`
			);
			expect(await constraintViolatedBy(insert)).toBe('audit_log_detail_schema_version');
		});
	});
});
