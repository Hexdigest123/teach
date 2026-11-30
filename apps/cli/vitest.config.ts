import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Integration tests read DATABASE_URL, REDIS_URL and the SMTP settings from the .env at the
// repository root. Variables that are already set, as in CI, win.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
	test: {
		expect: { requireAssertions: true },
		// Some tests start the command line as a process, and some wait for mail in Mailpit.
		testTimeout: 30_000,
		// Every file makes a database of its own, which takes longer when the workspaces test at once.
		hookTimeout: 60_000
	}
});
