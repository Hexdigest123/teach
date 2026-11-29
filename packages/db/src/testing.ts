import { randomBytes } from 'node:crypto';
import { parseEnv } from '@teach/config';
import { Client } from 'pg';
import { createDb, type DbHandle } from './client';
import { runMigrations } from './migrate';

export interface TestDatabase extends DbHandle {
	url: string;
	/** Closes the pool and removes the database. */
	drop: () => Promise<void>;
}

async function asAdmin(url: string, statement: string): Promise<void> {
	const client = new Client({ connectionString: url });
	await client.connect();
	try {
		await client.query(statement);
	} finally {
		await client.end();
	}
}

/**
 * Creates an empty database next to the one in DATABASE_URL, so that tests
 * never touch development data and test files do not see each other's rows.
 * Migrations are applied unless `migrate` is false.
 */
export async function createTestDatabase(
	options: { migrate?: boolean } = {}
): Promise<TestDatabase> {
	const { DATABASE_URL } = parseEnv(process.env, ['DATABASE_URL']);
	// Hexadecimal only, so the name needs no quoting.
	const name = `teach_test_${randomBytes(6).toString('hex')}`;
	await asAdmin(DATABASE_URL, `create database ${name}`);

	const url = new URL(DATABASE_URL);
	url.pathname = `/${name}`;
	const handle = createDb(url.href);
	const drop = async () => {
		await handle.close();
		await asAdmin(DATABASE_URL, `drop database if exists ${name} with (force)`);
	};

	try {
		if (options.migrate !== false) await runMigrations(handle.db);
	} catch (error) {
		await drop();
		throw error;
	}
	return { ...handle, url: url.href, drop };
}
