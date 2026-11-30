import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { makeFile, runSoak, type SoakOptions } from '../../../deploy/soak/upload-soak';

// The soak script runs against a mock of the contract it is written for: the source upload of a
// course, and the detailed health report. The real run needs a production build of the app with the
// upload route of M4 and is OPEN in docs/13.

const token = 'a-health-token-of-more-than-32-characters';
let server: Server | undefined;
afterEach(
	() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()))
);

interface Seen {
	uploads: {
		cookie?: string;
		origin?: string;
		action?: string;
		type?: string;
		bytes: number;
		fields: string[];
	}[];
}

async function start(behaviour: {
	rssAfter: (uploads: number) => number;
	status?: (index: number) => number;
	body?: string;
}): Promise<{ url: string; seen: Seen }> {
	const seen: Seen = { uploads: [] };
	server = createServer((request: IncomingMessage, response) => {
		if (request.method === 'GET' && request.url === '/health?detail') {
			if (request.headers.authorization !== `Bearer ${token}`) {
				response.writeHead(401).end('{}');
				return;
			}
			response.writeHead(200, { 'content-type': 'application/json' });
			response.end(
				JSON.stringify({
					status: 'ok',
					process: { rssBytes: behaviour.rssAfter(seen.uploads.length) * 1_048_576 }
				})
			);
			return;
		}
		if (request.method === 'POST' && request.url === '/courses/c1/sources?/upload') {
			const chunks: Buffer[] = [];
			request.on('data', (chunk: Buffer) => chunks.push(chunk));
			request.on('end', () => {
				const body = Buffer.concat(chunks);
				const fields = [...body.toString('latin1').matchAll(/name="([a-zA-Z]+)"/g)].map(
					(m) => m[1] as string
				);
				seen.uploads.push({
					cookie: request.headers.cookie,
					origin: request.headers.origin,
					action: request.headers['x-sveltekit-action'] as string | undefined,
					type: request.headers['content-type']?.split(';')[0],
					bytes: body.length,
					fields
				});
				const index = seen.uploads.length - 1;
				response.writeHead(behaviour.status?.(index) ?? 200, {
					'content-type': 'application/json'
				});
				response.end(
					behaviour.body ?? '{"type":"success","status":200,"data":"[{\\"outcomes\\":1}]"}'
				);
			});
			return;
		}
		response.writeHead(404).end();
	});
	await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
	return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

const options = (url: string, change: Partial<SoakOptions> = {}): SoakOptions => ({
	url,
	course: 'c1',
	cookie: 'session=abc',
	healthToken: token,
	files: 30,
	concurrency: 4,
	sizeMb: 0.05,
	warmup: 5,
	toleranceMb: 50,
	kind: 'lecture',
	settleMs: 5,
	...change
});

describe('makeFile', () => {
	it('makes files of the size asked for, each different', async () => {
		const a = makeFile(1, 0.25, 'x');
		const b = makeFile(2, 0.25, 'x');
		expect(a.size).toBe(262_144);
		expect(a.name).toMatch(/\.md$/);
		expect(await a.text()).not.toBe(await b.text());
	});
});

describe('runSoak', () => {
	it('passes when the memory stays flat, and sends the request the sources page sends', async () => {
		const { url, seen } = await start({ rssAfter: (n) => 200 + (n % 3) });
		const result = await runSoak(options(url));
		expect(result).toMatchObject({ ok: true, uploaded: 30, failed: 0, problems: [] });
		expect(result.readings.length).toBeGreaterThan(3);
		expect(seen.uploads).toHaveLength(30);
		for (const upload of seen.uploads) {
			expect(upload.cookie).toBe('session=abc');
			expect(upload.origin).toBe(url);
			expect(upload.action).toBe('true');
			expect(upload.type).toBe('multipart/form-data');
			expect(upload.fields).toEqual(['file', 'kind', 'examRole']);
			expect(upload.bytes).toBeGreaterThan(0.05 * 1_048_576);
		}
	});

	it('fails when the memory grows past the tolerance', async () => {
		const { url } = await start({ rssAfter: (n) => 200 + n * 10 });
		const result = await runSoak(options(url));
		expect(result.ok).toBe(false);
		expect(result.problems.join(' ')).toContain('memory at rest grew');
		expect(result.finalMb).toBeGreaterThan((result.baselineMb ?? 0) + 50);
	});

	it('fails when uploads fail or are refused, and says how many', async () => {
		const failing = await start({ rssAfter: () => 200, status: (i) => (i % 10 === 0 ? 500 : 200) });
		const result = await runSoak(options(failing.url));
		expect(result.ok).toBe(false);
		expect(result.failed).toBe(3);
		expect(result.problems[0]).toBe('3 of 30 uploads failed');
		await new Promise<void>((resolve) => server!.close(() => resolve()));

		const refusing = await start({
			rssAfter: () => 200,
			body: '{"type":"success","status":200,"data":"[{\\"status\\":\\"too_large\\"}]"}'
		});
		expect((await runSoak(options(refusing.url))).failed).toBe(30);
	});

	it('does not take a run for a pass when the memory cannot be read', async () => {
		const { url } = await start({ rssAfter: () => 200 });
		await expect(runSoak(options(url, { healthToken: 'wrong' }))).rejects.toThrow(
			'the health token is wrong'
		);
	});

	it('does not take a run for a pass when there are no uploads after the warm-up', async () => {
		const { url } = await start({ rssAfter: () => 200 });
		const result = await runSoak(options(url, { files: 3, warmup: 10 }));
		expect(result.ok).toBe(false);
		expect(result.problems.join(' ')).toContain('not enough uploads');
	});
});
