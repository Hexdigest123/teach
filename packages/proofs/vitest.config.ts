import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The integration test reads DATABASE_URL from the .env at the repository root.
const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

export default defineConfig({
	test: { expect: { requireAssertions: true }, hookTimeout: 30_000, testTimeout: 20_000 }
});
