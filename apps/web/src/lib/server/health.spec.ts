import { createDb, ping } from '@teach/db';
import { describe, expect, it, vi } from 'vitest';
import { checkHealth } from './health';
import { createRedis } from './redis';

const never = () => new Promise<never>(() => {});

describe('checkHealth', () => {
	it('is ok when every check answers', async () => {
		const health = await checkHealth({
			database: () => Promise.resolve(),
			redis: () => Promise.resolve('PONG')
		});
		expect(health).toEqual({ status: 'ok', checks: { database: 'ok', redis: 'ok' } });
	});

	it('fails as a whole when one check rejects, and still reports the others', async () => {
		const health = await checkHealth({
			database: () => Promise.reject(new Error('down')),
			redis: () => Promise.resolve('PONG')
		});
		expect(health).toEqual({ status: 'fail', checks: { database: 'fail', redis: 'ok' } });
	});

	it('treats a check that throws at once as failed', async () => {
		const health = await checkHealth({
			database: () => {
				throw new Error('not configured');
			}
		});
		expect(health).toEqual({ status: 'fail', checks: { database: 'fail' } });
	});

	it('gives up on a check that does not answer in time', async () => {
		const onFailure = vi.fn();
		const started = performance.now();
		const health = await checkHealth(
			{ database: never, redis: never },
			{ timeoutMs: 30, onFailure }
		);

		expect(health).toEqual({ status: 'fail', checks: { database: 'fail', redis: 'fail' } });
		// Both waited at the same time, not one after the other.
		expect(performance.now() - started).toBeLessThan(500);
		expect(onFailure.mock.calls).toEqual([
			['database', 'TimeoutError'],
			['redis', 'TimeoutError']
		]);
	});

	it('reports a reason without the message of the error', async () => {
		const onFailure = vi.fn();
		const refused = Object.assign(new Error('connect ECONNREFUSED db.internal:5432'), {
			code: 'ECONNREFUSED'
		});
		await checkHealth(
			{
				direct: () => Promise.reject(refused),
				wrapped: () => Promise.reject(new Error('query failed for user app', { cause: refused })),
				plain: () => Promise.reject(new RangeError('secret-host is unreachable')),
				// A promise may reject with anything.
				// eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
				odd: () => Promise.reject('just a string')
			},
			{ onFailure }
		);
		expect(onFailure.mock.calls).toEqual([
			['direct', 'ECONNREFUSED'],
			['wrapped', 'ECONNREFUSED'],
			['plain', 'RangeError'],
			['odd', 'unknown']
		]);
	});
});

describe('the real clients against a port where nothing listens', () => {
	it('fail quickly instead of hanging', async () => {
		const database = createDb('postgres://nobody:nothing@127.0.0.1:1/none');
		const redis = createRedis('redis://127.0.0.1:1');
		const onFailure = vi.fn();
		const started = performance.now();

		try {
			const health = await checkHealth(
				{ database: () => ping(database.db), redis: () => redis.ping() },
				{ onFailure }
			);
			expect(health).toEqual({ status: 'fail', checks: { database: 'fail', redis: 'fail' } });
			expect(performance.now() - started).toBeLessThan(1_900);
			expect(Object.fromEntries(onFailure.mock.calls as [string, string][])).toEqual({
				database: 'ECONNREFUSED',
				redis: expect.stringMatching(/^(ECONNREFUSED|MaxRetriesPerRequestError)$/) as string
			});
		} finally {
			redis.disconnect();
			await database.close();
		}
	});
});
