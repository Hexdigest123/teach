import { sql } from 'drizzle-orm';
import type { Executor } from './client';

/** The major version of the server: 18 for 18.7. */
export async function serverMajorVersion(db: Executor): Promise<number> {
	const result = await db.execute<{ version: string }>(
		sql`select current_setting('server_version_num') as version`
	);
	return Math.floor(Number(result.rows[0]?.version ?? 0) / 10_000);
}

export interface Contents {
	/** Tables, views, sequences and the like in schemas that are not the system's, as `schema.name`. */
	relations: string[];
	/** Schemas that are not the system's and not `public`. */
	schemas: string[];
}

/**
 * What a database holds that a restore would collide with. An empty database, as `create database`
 * makes it, holds nothing: no relation anywhere, and no schema but `public`.
 */
export async function databaseContents(db: Executor): Promise<Contents> {
	const relations = await db.execute<{ name: string }>(sql`
		select n.nspname || '.' || c.relname as name
		from pg_class c
		join pg_namespace n on n.oid = c.relnamespace
		where n.nspname not in ('pg_catalog', 'information_schema')
			and n.nspname not like 'pg\_toast%'
			and n.nspname not like 'pg\_temp%'
			and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
		order by 1
		limit 1000`);
	const schemas = await db.execute<{ name: string }>(sql`
		select nspname as name
		from pg_namespace
		where nspname not in ('public', 'information_schema')
			and nspname not like 'pg\_%'
		order by 1`);
	return {
		relations: relations.rows.map((row) => row.name),
		schemas: schemas.rows.map((row) => row.name)
	};
}

/** How many tables the database holds outside the system's schemas: the tables a restore brought. */
export async function countTables(db: Executor): Promise<number> {
	const result = await db.execute<{ total: string }>(sql`
		select count(*) as total
		from pg_class c
		join pg_namespace n on n.oid = c.relnamespace
		where n.nspname not in ('pg_catalog', 'information_schema')
			and n.nspname not like 'pg\_toast%'
			and n.nspname not like 'pg\_temp%'
			and c.relkind in ('r', 'p')`);
	return Number(result.rows[0]?.total ?? 0);
}
