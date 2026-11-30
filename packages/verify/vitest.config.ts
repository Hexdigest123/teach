import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		expect: { requireAssertions: true },
		// The verifier integration test starts the Python service: `bun run verifier:test`.
		exclude: ['**/node_modules/**', 'src/verifier.integration.test.ts']
	}
});
