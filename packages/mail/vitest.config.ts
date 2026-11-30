import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		expect: { requireAssertions: true },
		// The integration tests wait for messages to arrive in Mailpit.
		testTimeout: 15_000
	}
});
