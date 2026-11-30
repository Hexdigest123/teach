import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests that need a database read DATABASE_URL from the .env at the repository root.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
	test: {
		expect: { requireAssertions: true },
		// The integration test starts the verifier and the runner: `bun run test:integration`.
		exclude: ['**/node_modules/**', 'src/**/*.integration.test.ts'],
		hookTimeout: 30_000,
		// A test that makes or migrates a database, or waits for a connection while the workspaces test at once, takes longer than the 5 seconds of the default.
		testTimeout: 30_000
	}
});
