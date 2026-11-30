import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Integration tests read DATABASE_URL and REDIS_URL from the .env at the repository
// root. Variables that are already set, as in CI, win.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
	test: {
		expect: { requireAssertions: true },
		// The file makes a database of its own, which takes longer when the workspaces test at once.
		hookTimeout: 60_000,
		// A test that makes or migrates a database, or waits for a connection while the workspaces test at once, takes longer than the 5 seconds of the default.
		testTimeout: 30_000
	}
});
