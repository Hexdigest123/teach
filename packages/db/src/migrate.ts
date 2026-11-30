import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Db, Executor } from './client';

export const migrationsFolder = fileURLToPath(new URL('../migrations', import.meta.url));

/** Applies every migration that the database has not seen yet. */
export async function runMigrations(db: Db): Promise<void> {
	await migrate(db, { migrationsFolder });
}

export interface MigrationStatus {
	/** The names of the migrations in the folder, oldest first. */
	onDisk: string[];
	/** How many migrations the database has recorded. */
	applied: number;
	/** The migrations on disk that the database has not recorded yet, oldest first. */
	pending: string[];
}

/**
 * Which migrations the database has and which are still to come. Drizzle records each
 * migration with the time from its journal and applies those newer than the last it has
 * recorded; the same rule is used here. A database that was never migrated has none.
 */
export async function migrationStatus(db: Executor): Promise<MigrationStatus> {
	const journal = JSON.parse(readFileSync(`${migrationsFolder}/meta/_journal.json`, 'utf8')) as {
		entries: { tag: string; when: number }[];
	};
	const onDisk = journal.entries.map((entry) => entry.tag);

	const present = await db.execute<{ present: boolean }>(
		sql`select to_regclass('drizzle.__drizzle_migrations') is not null as present`
	);
	if (!present.rows[0]?.present) return { onDisk, applied: 0, pending: onDisk };

	const recorded = await db.execute<{ applied: string; latest: string | null }>(
		sql`select count(*) as applied, max(created_at) as latest from drizzle.__drizzle_migrations`
	);
	const applied = Number(recorded.rows[0]?.applied ?? 0);
	const latest = recorded.rows[0]?.latest ?? null;
	const pending = journal.entries
		.filter((entry) => latest === null || entry.when > Number(latest))
		.map((entry) => entry.tag);
	return { onDisk, applied, pending };
}
