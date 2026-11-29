import { expect, test } from '@playwright/test';

// Needs the Compose stack: PostgreSQL and Redis must be running.
test('the health endpoint reports the database and Redis as reachable', async ({ request }) => {
	const response = await request.get('/health');

	expect(response.status()).toBe(200);
	expect(response.headers()['cache-control']).toBe('no-store');
	expect(await response.json()).toEqual({
		status: 'ok',
		checks: { database: 'ok', redis: 'ok' }
	});
});
