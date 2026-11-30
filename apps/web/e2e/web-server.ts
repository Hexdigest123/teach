import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { parseEnv } from '@teach/config';
import { dropE2eDatabase, keepE2eDatabase, prepareE2eDatabase } from '@teach/db/e2e';
import { Redis } from 'ioredis';
import { e2eRedisDatabase } from './environment.ts';

// The web server of the browser tests, run by Playwright (see playwright.config.ts). It
// builds the app, creates and migrates the database of this run, starts the production
// server on it, and, when Playwright asks it to stop, waits for the server to end and
// then drops the database. The order is the point: nothing connects to the database
// before it exists and is migrated, and nothing is dropped under a server that still runs.

const webDir = path.resolve(import.meta.dirname, '..');
const port = Number(process.env.PORT);
const { DATABASE_URL, REDIS_URL } = parseEnv(process.env, ['DATABASE_URL', 'REDIS_URL']);
const keep = process.env.E2E_KEEP_DB === '1';

// The build needs no database, so it runs first and the new database is not idle while it runs.
const build = spawnSync('bun', ['run', 'build'], { cwd: webDir, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

const prepared = await prepareE2eDatabase(DATABASE_URL, port);
if (prepared.dropped.length > 0) {
	console.error(`Dropped the leftover test databases ${prepared.dropped.join(', ')}.`);
}

// The sessions of earlier runs stay in Redis for thirty days, for people that no longer exist.
// The Redis database of the runs is theirs alone, and is emptied (SCAN and UNLINK of what the
// app keeps there, never FLUSHDB) when no run on another port is using it.
async function emptyRedisDatabase(): Promise<void> {
	if (new URL(REDIS_URL).pathname !== `/${e2eRedisDatabase}`) {
		throw new Error('REDIS_URL is not the Redis database of the browser tests');
	}
	const redis = new Redis(REDIS_URL);
	try {
		let cursor = '0';
		do {
			const [next, keys] = await redis.scan(cursor, 'MATCH', 'auth:*', 'COUNT', 500);
			cursor = next;
			if (keys.length > 0) await redis.unlink(...keys);
		} while (cursor !== '0');
	} finally {
		redis.disconnect();
	}
}
if (!prepared.othersActive) await emptyRedisDatabase();

async function finish(): Promise<void> {
	if (keep) {
		await keepE2eDatabase(DATABASE_URL, port);
		console.error(`E2E_KEEP_DB is set: the database ${prepared.name} is kept.`);
	} else {
		await dropE2eDatabase(DATABASE_URL, port);
	}
}

// The command of the `start` script, as it is in production, with the variables of this process.
const server: ChildProcess = spawn('bun', ['--env-file=../../.env', './build'], {
	cwd: webDir,
	stdio: 'inherit'
});
const exited = new Promise<number>((resolve) => {
	server.on('close', (code, signal) => resolve(code ?? (signal === null ? 1 : 0)));
});

// Playwright signals the whole process group, so the server is asked to stop as well;
// signalling it again is harmless.
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
	process.on(signal, () => {
		if (stopping) return;
		stopping = true;
		server.kill('SIGTERM');
		// A server that does not end in time is killed, so that the database can go.
		setTimeout(() => server.kill('SIGKILL'), 20_000).unref();
	});
}

const code = await exited;
await finish();
process.exit(stopping ? 0 : code);
