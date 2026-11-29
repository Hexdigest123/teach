import { defineConfig } from '@playwright/test';

const port = 4173;
const origin = `http://localhost:${port}`;

export default defineConfig({
	testDir: 'e2e',
	testMatch: '**/*.e2e.ts',
	forbidOnly: !!process.env.CI,
	// German is the base locale, so the tests speak German unless they say otherwise.
	use: { baseURL: origin, locale: 'de-DE' },
	// The tests run against the production build on the Bun adapter.
	webServer: {
		command: 'bun run build && bun run start',
		url: origin,
		env: { PORT: String(port), ORIGIN: origin },
		reuseExistingServer: !process.env.CI
	}
});
