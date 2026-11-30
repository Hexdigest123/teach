import { defineConfig } from 'vitest/config';

// Starts the Python service itself, so it needs uv and the project in services/verifier.
export default defineConfig({
	test: {
		expect: { requireAssertions: true },
		include: ['src/verifier.integration.test.ts'],
		hookTimeout: 120_000,
		testTimeout: 30_000
	}
});
