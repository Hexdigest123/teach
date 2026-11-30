import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

// Starts the verifier and the runner itself (uv, bubblewrap) on free ports, and a database.
export default defineConfig({
	test: {
		include: ['src/**/*.integration.test.ts'],
		expect: { requireAssertions: true },
		hookTimeout: 180_000,
		testTimeout: 240_000
	}
});
