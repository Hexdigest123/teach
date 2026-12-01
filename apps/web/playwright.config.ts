import { defineConfig } from '@playwright/test';
import { e2eServiceUrls, useE2eEnvironment } from './e2e/environment.ts';

// The browser tests run the production build on the Bun adapter against a database and a
// Redis database of their own, so that the development database never collects the
// accounts they create (and a first admin can still be bootstrapped there):
//
// - The database is named after the development one and the port of the run, for example
//   teach_e2e_4173 for teach. e2e/web-server.ts, which is the web server below, builds the
//   app, creates and migrates that database (dropping leftovers of earlier runs first),
//   starts the server on it, and drops the database after the server has stopped. Playwright
//   starts the web server before any global setup, so the database is made there, and
//   e2e/global-setup.ts then checks that the run has a migrated, empty database of its own.
// - The workers read DATABASE_URL and REDIS_URL from the environment, and this module
//   replaces both before anything starts, in the runner and again in every worker, so the
//   server and the tests are on the same database. Redis database 12 is theirs.
// - E2E_KEEP_DB=1 keeps the database, which is named when the run starts; the next run on
//   the same port replaces it, and `drop database` removes it by hand.
//
// Another checkout that runs these tests at the same time sets its own E2E_PORT, and gets
// a database of its own with it.
const environment = useE2eEnvironment();
const origin = `http://localhost:${environment.port}`;
const services = e2eServiceUrls(environment.port);

// The runner prints the notice; the workers load this file as well and stay quiet.
if (environment.keep && process.env.TEST_WORKER_INDEX === undefined) {
	console.log(
		`E2E_KEEP_DB is set: the database ${environment.databaseName} is kept after the run.`
	);
}

export default defineConfig({
	testDir: 'e2e',
	testMatch: '**/*.e2e.ts',
	forbidOnly: !!process.env.CI,
	globalSetup: './e2e/global-setup.ts',
	// German is the base locale, so the tests speak German unless they say otherwise.
	use: { baseURL: origin, locale: 'de-DE' },
	webServer: {
		command: 'bun e2e/web-server.ts',
		// The health endpoint answers only when the database and Redis do.
		url: `${origin}/health`,
		// The limits per IP address read the address of the client from this header, as
		// they will behind the proxy. Without it every test would share the address of
		// the test machine, so a test that needs its own address sends X-Forwarded-For.
		env: {
			PORT: String(environment.port),
			ORIGIN: origin,
			ADDRESS_HEADER: 'x-forwarded-for',
			DATABASE_URL: environment.databaseUrl,
			REDIS_URL: environment.redisUrl,
			// The first admin is invited by the tests that need one, not by the start-up.
			// The checks of the session player go to a verifier and a runner that the spec starts.
			VERIFIER_URL: services.verifier,
			RUNNER_URL: services.runner,
			ADMIN_EMAIL: '',
			// No browser test calls a model: a stand-in key, so a real one is never spent.
			MISTRAL_API_KEY: 'fake-mistral-key-for-e2e-only',
			ANTHROPIC_API_KEY: '',
			SHUTDOWN_TIMEOUT: '5'
		},
		// The server has to end before its database is dropped.
		gracefulShutdown: { signal: 'SIGTERM', timeout: 30_000 },
		// A server that is already there would be on another database.
		reuseExistingServer: false
	}
});
