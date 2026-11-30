import { describe, expect, it } from 'vitest';
import { RunnerClient, RunnerError, parseRunResponse } from './client';

const good = {
	status: 'ok',
	results: [
		{
			index: 0,
			ok: true,
			value: { int: '3' },
			stdout: '',
			stdoutTruncated: false,
			wallMs: 1,
			cpuMs: 1
		},
		{
			index: 1,
			ok: false,
			error: { type: 'ZeroDivisionError', message: 'x' },
			stdout: 'p',
			stdoutTruncated: false,
			wallMs: 1,
			cpuMs: 1
		}
	],
	stderr: '',
	stderrTruncated: false,
	exitCode: 0,
	signal: null,
	timing: { wallMs: 5, cpuMs: 4 },
	isolation: { name: 'bubblewrap', level: 'weak' }
};

function fakeFetch(
	status: number,
	body: unknown,
	seen?: { url?: string; body?: unknown }
): typeof fetch {
	return ((url: string, init?: RequestInit) => {
		if (seen) {
			seen.url = url;
			seen.body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
		}
		return Promise.resolve(
			new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
		);
	}) as typeof fetch;
}

const request = { code: 'def f(): pass', entry: 'f', inputs: [[]] };

describe('parseRunResponse', () => {
	it('accepts a well-formed response', () => {
		const parsed = parseRunResponse(good);
		expect(parsed.results[0]).toMatchObject({ ok: true, value: { int: '3' } });
		expect(parsed.results[1]).toMatchObject({ ok: false, error: { type: 'ZeroDivisionError' } });
	});

	it.each([
		['not an object', []],
		['unknown status', { ...good, status: 'passed' }],
		[
			'result value not a wire value',
			{ ...good, results: [{ ...good.results[0], value: { int: 3 } }] }
		],
		['no isolation', { ...good, isolation: undefined }],
		['no timing', { ...good, timing: null }]
	])('rejects %s', (_, body) => {
		expect(() => parseRunResponse(body)).toThrow(RunnerError);
	});

	it('drops fields that are not part of the contract', () => {
		const parsed = parseRunResponse({ ...good, verdict: 'correct' }) as unknown as Record<
			string,
			unknown
		>;
		expect(parsed.verdict).toBeUndefined();
	});
});

describe('RunnerClient', () => {
	it('posts the request with snake_case limits and trims the base URL', async () => {
		const seen: { url?: string; body?: unknown } = {};
		const client = new RunnerClient({
			baseUrl: 'http://runner:8002/',
			fetch: fakeFetch(200, good, seen)
		});
		await client.run({ ...request, limits: { wallSeconds: 3, memoryMb: 128 } });
		expect(seen.url).toBe('http://runner:8002/run');
		expect(seen.body).toEqual({ ...request, limits: { wall_seconds: 3, memory_mb: 128 } });
	});

	it.each([
		[503, { error: { code: 'busy', message: 'full' } }, 'busy'],
		[400, { error: { code: 'invalid_request', message: 'bad' } }, 'invalid_request'],
		[500, { error: { code: 'execution_failed', message: 'x' } }, 'server_error'],
		[502, 'not json', 'server_error'],
		[200, 'not json', 'bad_response']
	])('maps status %i to %s', async (status, body, code) => {
		const client = new RunnerClient({ baseUrl: 'http://r', fetch: fakeFetch(status, body) });
		await expect(client.run(request)).rejects.toMatchObject({ code });
	});

	it('maps a network failure to unreachable and a slow answer to timeout', async () => {
		const down = (() => Promise.reject(new TypeError('fetch failed'))) as unknown as typeof fetch;
		await expect(
			new RunnerClient({ baseUrl: 'http://r', fetch: down }).run(request)
		).rejects.toMatchObject({
			code: 'unreachable'
		});
		const slow = ((_: string, init?: RequestInit) =>
			new Promise((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
			})) as unknown as typeof fetch;
		const client = new RunnerClient({ baseUrl: 'http://r', fetch: slow, slackMs: 20 });
		await expect(client.run({ ...request, limits: { wallSeconds: 0.01 } })).rejects.toMatchObject({
			code: 'timeout'
		});
	});

	it('reads the isolation from the health endpoint', async () => {
		const client = new RunnerClient({
			baseUrl: 'http://r',
			fetch: fakeFetch(200, { status: 'ok', isolation: { name: 'gvisor', level: 'gvisor' } })
		});
		expect(await client.health()).toEqual({ isolation: { name: 'gvisor', level: 'gvisor' } });
	});
});
