import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const rootEnv = fileURLToPath(new URL('../../.env', import.meta.url));
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

// The integration test starts a dev server, which needs Mailpit and takes a while; it is not
// part of `bun run test`. Run it with `bun run --filter @teach/worker test:integration`.
export default defineConfig({
	test: {
		include: ['src/**/*.itest.ts'],
		expect: { requireAssertions: true },
		hookTimeout: 90_000,
		testTimeout: 90_000
	}
});
