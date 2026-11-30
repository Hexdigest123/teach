import { defineConfig } from '@playwright/test';

// Another checkout that runs these tests at the same time sets its own port.
const port = Number(process.env.E2E_PORT ?? 4173);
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
		// The limits per IP address read the address of the client from this header, as
		// they will behind the proxy. Without it every test would share the address of
		// the test machine, so a test that needs its own address sends X-Forwarded-For.
		env: { PORT: String(port), ORIGIN: origin, ADDRESS_HEADER: 'x-forwarded-for' },
		reuseExistingServer: !process.env.CI
	}
});
