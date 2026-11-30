import { Client } from 'pg';
import { createDb } from './client';
import { runMigrations } from './migrate';

// The database of the browser tests. It is named after the development database and
// the port of the run, so that checkouts that run at the same time each have their own:
// teach, teach_e2e_4173, teach_e2e_4190. A database that this module made carries a
// comment, and only a database with that comment is ever dropped as a leftover.

const suffix = /_e2e_\d+$/;
const createdMarker = 'teach-e2e created=';
const keptMarker = 'teach-e2e kept';

/** A leftover is dropped only when it is at least this old; a run that just began has no connection yet. */
export const staleAfterMs = 10 * 60_000;

export interface E2eDatabase {
	name: string;
	/** The connection string of the database of the run. */
	url: string;
	/** The development database it was derived from, which is also where the statements that create and drop it run. */
	baseUrl: string;
}

function withDatabase(url: string, name: string): string {
	const parsed = new URL(url);
	parsed.pathname = `/${name}`;
	return parsed.href;
}

/**
 * The database of the run on `port` that belongs to the development database in `url`.
 * Given the url of such a database it answers for the development database it came
 * from, so deriving twice gives the same result.
 */
export function e2eDatabaseFor(url: string, port: number): E2eDatabase {
	if (!Number.isInteger(port) || port < 1 || port > 65_535) {
		throw new RangeError('The port of the run is not a port');
	}
	const development = decodeURIComponent(new URL(url).pathname.slice(1)).replace(suffix, '');
	// Lower case letters, digits and underscores, so that the name needs no quoting.
	if (!/^[a-z][a-z0-9_]{0,40}$/.test(development)) {
		throw new RangeError('The name of the database cannot take a suffix');
	}
	const name = `${development}_e2e_${port}`;
	return { name, url: withDatabase(url, name), baseUrl: withDatabase(url, development) };
}

/** The number of connections to a database, not counting this one. */
async function connectionsTo(client: Client, name: string): Promise<number> {
	const { rows } = await client.query<{ count: string }>(
		'select count(*) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()',
		[name]
	);
	return Number(rows[0]?.count ?? 0);
}

async function withAdmin<T>(baseUrl: string, run: (client: Client) => Promise<T>): Promise<T> {
	const client = new Client({ connectionString: baseUrl });
	await client.connect();
	try {
		return await run(client);
	} finally {
		await client.end();
	}
}

export interface PreparedE2eDatabase extends E2eDatabase {
	/** The names of the leftovers of earlier runs that were dropped. */
	dropped: string[];
	/** Whether a run on another port is connected to its database, so that what the runs share is in use. */
	othersActive: boolean;
}

/**
 * Makes the database of the run: drops the leftovers of earlier runs, drops a database
 * of this name that is not in use, creates it empty and applies the migrations.
 *
 * A leftover is a database that has the prefix of this development database, carries
 * the comment of this module with a creation time at least `staleAfterMs` ago, and has
 * no connection. One that is kept (see `keepE2eDatabase`) or in use, or that someone
 * else made, is left alone. A database of the run's own name that has connections is a
 * run in progress: that is an error. `othersActive` says whether a database of another run
 * has connections, which is when what the runs share, their Redis database, is in use.
 */
export async function prepareE2eDatabase(
	url: string,
	port: number,
	options: { now?: Date } = {}
): Promise<PreparedE2eDatabase> {
	const database = e2eDatabaseFor(url, port);
	const now = options.now ?? new Date();
	const dropped: string[] = [];
	let othersActive = false;

	await withAdmin(database.baseUrl, async (client) => {
		const prefix = database.name.slice(0, database.name.lastIndexOf('_e2e_') + '_e2e_'.length);
		const { rows } = await client.query<{ name: string; comment: string | null }>(
			`select datname as name, shobj_description(oid, 'pg_database') as comment
			 from pg_database where datname like $1 and datname <> $2`,
			[`${prefix.replaceAll('_', '\\_')}%`, database.name]
		);
		for (const { name, comment } of rows) {
			if (!/^[a-z][a-z0-9_]*$/.test(name) || !suffix.test(name)) continue;
			if ((await connectionsTo(client, name)) > 0) {
				othersActive = true;
				continue;
			}
			if (!comment?.startsWith(createdMarker)) continue;
			const created = Date.parse(comment.slice(createdMarker.length));
			if (Number.isNaN(created) || now.getTime() - created < staleAfterMs) continue;
			try {
				// Without force: a connection that arrived meanwhile makes this fail.
				await client.query(`drop database "${name}"`);
				dropped.push(name);
			} catch {
				// In use after all.
			}
		}

		if ((await connectionsTo(client, database.name)) > 0) {
			throw new Error(`The database ${database.name} is in use: another run on port ${port}?`);
		}
		await client.query(`drop database if exists "${database.name}"`);
		await client.query(`create database "${database.name}"`);
		await client.query(
			`comment on database "${database.name}" is '${createdMarker}${now.toISOString()}'`
		);
	});

	const handle = createDb(database.url);
	try {
		await runMigrations(handle.db);
	} finally {
		await handle.close();
	}
	return { ...database, dropped, othersActive };
}

/** Drops the database of the run, connections included. Dropping one that is not there is not an error. */
export async function dropE2eDatabase(url: string, port: number): Promise<void> {
	const database = e2eDatabaseFor(url, port);
	await withAdmin(database.baseUrl, (client) =>
		client.query(`drop database if exists "${database.name}" with (force)`)
	);
}

/** Marks the database of the run as one to keep, so that no later run drops it as a leftover. */
export async function keepE2eDatabase(url: string, port: number): Promise<void> {
	const database = e2eDatabaseFor(url, port);
	await withAdmin(database.baseUrl, (client) =>
		client.query(`comment on database "${database.name}" is '${keptMarker}'`)
	);
}
