import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
/** What a query module accepts: the database or an open transaction. */
export type Executor = Db | Tx;

export interface DbHandle {
	db: Db;
	pool: Pool;
	close: () => Promise<void>;
}

export function createDb(url: string): DbHandle {
	const pool = new Pool({ connectionString: url, connectionTimeoutMillis: 5_000 });
	// pg reports a lost idle connection as an 'error' event and replaces the
	// client itself. Without a listener that event would end the process.
	pool.on('error', () => {});
	return {
		db: drizzle(pool, { schema }),
		pool,
		close: () => pool.end()
	};
}

/** Resolves when the database answers a query. */
export async function ping(db: Executor): Promise<void> {
	await db.execute(sql`select 1`);
}
