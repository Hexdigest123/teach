import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		expect: { requireAssertions: true },
		// The integration test starts the Python service: `bun run --filter @teach/lean test:integration`.
		exclude: ['**/node_modules/**', 'src/lean.integration.test.ts']
	}
});
