import { describe, expect, it, vi } from 'vitest';
import { bearerMatches, detailedHealth, type DetailDependencies } from './detail.ts';

const token = 'a-health-token-of-more-than-32-characters';

function dependencies(change: Partial<DetailDependencies> = {}): DetailDependencies {
	return {
		token,
		authorization: `Bearer ${token}`,
		health: () => Promise.resolve({ status: 'ok', checks: { database: 'ok', redis: 'ok' } }),
		queues: () =>
			Promise.resolve([
				{
					queue: 'ingest',
					queued: 2,
					running: 1,
					oldestQueuedSeconds: 30,
					failedLastHour: 0,
					succeededLastHour: 5
				}
			]),
		memory: () => ({ rss: 120_000_000, heapUsed: 40_000_000 }),
		uptime: () => 1234.9,
		now: () => new Date('2026-11-30T12:00:00Z'),
		...change
	};
}

describe('bearerMatches', () => {
	it('accepts exactly the configured token', () => {
		expect(bearerMatches(`Bearer ${token}`, token)).toBe(true);
		expect(bearerMatches(`Bearer ${token}x`, token)).toBe(false);
		expect(bearerMatches(`bearer ${token}`, token)).toBe(false);
		expect(bearerMatches(token, token)).toBe(false);
		expect(bearerMatches(null, token)).toBe(false);
		expect(bearerMatches('Bearer ', token)).toBe(false);
	});

	it('accepts nothing when no token is configured', () => {
		expect(bearerMatches('Bearer ', undefined)).toBe(false);
		expect(bearerMatches('Bearer x', '')).toBe(false);
	});
});

describe('detailedHealth', () => {
	it('is off without a configured token, and does not even look at the dependencies', async () => {
		const health = vi.fn();
		const result = await detailedHealth(dependencies({ token: undefined, health }));
		expect(result.status).toBe(404);
		expect(health).not.toHaveBeenCalled();
	});

	it('refuses a request without the token or with a wrong one, with 401 and nothing of the report', async () => {
		for (const authorization of [null, 'Bearer nope', `Basic ${token}`]) {
			const queues = vi.fn();
			const result = await detailedHealth(dependencies({ authorization, queues }));
			expect(result.status).toBe(401);
			expect(result.headers?.['www-authenticate']).toBe('Bearer realm="health"');
			expect(JSON.stringify(result.body)).not.toContain('ingest');
			expect(queues).not.toHaveBeenCalled();
		}
	});

	it('reports the checks, the process and the queues to a monitor that has the token', async () => {
		const result = await detailedHealth(dependencies());
		expect(result.status).toBe(200);
		expect(result.body).toEqual({
			status: 'ok',
			checks: { database: 'ok', redis: 'ok' },
			uptimeSeconds: 1234,
			process: { rssBytes: 120_000_000, heapUsedBytes: 40_000_000 },
			queues: [expect.objectContaining({ queue: 'ingest', queued: 2 })]
		});
		expect(JSON.stringify(result.body)).not.toContain(token);
	});

	it('answers 503 when a dependency fails, and says the queues are unavailable when they cannot be read', async () => {
		const result = await detailedHealth(
			dependencies({
				health: () =>
					Promise.resolve({ status: 'fail', checks: { database: 'fail', redis: 'ok' } }),
				queues: () => Promise.reject(new Error('connection refused to db.internal'))
			})
		);
		expect(result.status).toBe(503);
		expect(result.body).toMatchObject({ status: 'fail', queues: 'unavailable' });
		expect(JSON.stringify(result.body)).not.toContain('db.internal');
	});
});
