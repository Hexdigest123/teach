import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from '@teach/config';
import { createDb } from '@teach/db';
import { e2eDatabaseFor } from '@teach/db/e2e';
import { migrationsFolder } from '@teach/db/migrate';

// Runs once the web server is up, which is after web-server.ts has created the database.
// It refuses to go on unless the tests are about to use a database that is named for this
// run, migrated and empty: that is what makes the order of the start-up hold, and it stops
// a run that has somehow been pointed at the development database.
export default async function globalSetup(): Promise<void> {
	const { DATABASE_URL } = parseEnv(process.env, ['DATABASE_URL']);
	const port = Number(process.env.E2E_PORT ?? 4173);
	const expected = e2eDatabaseFor(DATABASE_URL, port);
	if (DATABASE_URL !== expected.url) {
		throw new Error(
			`The browser tests would use ${new URL(DATABASE_URL).pathname.slice(1)}, not ${expected.name}`
		);
	}

	const journal = JSON.parse(
		readFileSync(path.join(migrationsFolder, 'meta/_journal.json'), 'utf8')
	) as { entries: unknown[] };

	const handle = createDb(DATABASE_URL);
	try {
		const { rows } = await handle.pool.query<{ migrations: string; rows: string }>(
			`select (select count(*) from drizzle.__drizzle_migrations) as migrations,
			        (select count(*) from "user") + (select count(*) from invitation) + (select count(*) from audit_log) as rows`
		);
		if (Number(rows[0]?.migrations) !== journal.entries.length) {
			throw new Error(`The database ${expected.name} is not migrated`);
		}
		if (Number(rows[0]?.rows) !== 0) {
			throw new Error(`The database ${expected.name} is not empty at the start of the run`);
		}
	} finally {
		await handle.close();
	}
}
