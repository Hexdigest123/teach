import { defineConfig } from 'vitest/config';

// Starts the Lean service itself (fake kernel, or the real one with LEAN_KERNEL=lean), so it
// needs uv and the project in services/lean.
export default defineConfig({
	test: {
		expect: { requireAssertions: true },
		include: ['src/lean.integration.test.ts'],
		hookTimeout: 120_000,
		testTimeout: 120_000
	}
});
