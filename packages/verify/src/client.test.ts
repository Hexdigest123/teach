import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	VerifierProtocolError,
	VerifierSpecError,
	VerifierUnavailableError,
	createVerifierClient,
	isCorrect,
	type CheckResult
} from './index';

const correct: CheckResult = {
	verdict: 'correct',
	score: 1,
	reason: null,
	message: null,
	details: { method: 'symbolic' },
	primitive: 'expression',
	source: 'cas',
	engine: 'teach-verifier/0.1.0 sympy/1.14.0',
	elapsed_ms: 3.2
};

type Handler = (request: IncomingMessage, body: string, response: ServerResponse) => void;

let server: Server;
let baseUrl: string;
let handler: Handler;
let seen: { method?: string; url?: string; body: string }[];

beforeEach(async () => {
	seen = [];
	handler = (_request, _body, response) => {
		response.setHeader('content-type', 'application/json');
		response.end(JSON.stringify(correct));
	};
	server = createServer((request, response) => {
		let body = '';
		request.on('data', (chunk: Buffer) => (body += chunk.toString()));
		request.on('end', () => {
			seen.push({ method: request.method, url: request.url, body });
			handler(request, body, response);
		});
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
	server.closeAllConnections();
	await new Promise<void>((resolve) => server.close(() => resolve()));
});

const spec = { primitive: 'expression', expected: ['Add', 'x', 1] } as const;

describe('verifier client', () => {
	it('sends the specification, the answer and the time limit', async () => {
		const client = createVerifierClient({ baseUrl: `${baseUrl}/`, timeoutMs: 900 });
		const result = await client.check(spec, ['Add', 1, 'x']);
		expect(result).toEqual(correct);
		expect(isCorrect(result)).toBe(true);
		expect(seen[0]?.method).toBe('POST');
		expect(seen[0]?.url).toBe('/check');
		expect(JSON.parse(seen[0]?.body ?? '')).toEqual({
			checker_spec: spec,
			answer: ['Add', 1, 'x'],
			timeout_ms: 900
		});
	});

	it('carries the verdict source and passes partial scores through', async () => {
		handler = (_request, _body, response) => {
			response.setHeader('content-type', 'application/json');
			response.end(
				JSON.stringify({
					...correct,
					verdict: 'incorrect',
					score: 0.5,
					source: 'key',
					primitive: 'choice'
				})
			);
		};
		const result = await createVerifierClient({ baseUrl }).check(
			{ primitive: 'choice', expected: ['a', 'b'], partial: 'proportional' },
			['a']
		);
		expect(result.source).toBe('key');
		expect(result.score).toBe(0.5);
		expect(isCorrect(result)).toBe(false);
	});

	it('hands an inconclusive timeout on as a result, never as a pass', async () => {
		handler = (_request, _body, response) => {
			response.setHeader('content-type', 'application/json');
			response.end(
				JSON.stringify({ ...correct, verdict: 'inconclusive', score: 0, reason: 'timeout' })
			);
		};
		const result = await createVerifierClient({ baseUrl }).check(spec, 'x');
		expect(result.verdict).toBe('inconclusive');
		expect(isCorrect(result)).toBe(false);
	});

	it('refuses a specification of the wrong shape without calling the service', async () => {
		const client = createVerifierClient({ baseUrl });
		await expect(client.check({ primitive: 'number' } as never, 1)).rejects.toBeInstanceOf(
			VerifierSpecError
		);
		expect(seen).toHaveLength(0);
	});

	it('turns a 422 of the service into a specification error with its message', async () => {
		handler = (_request, _body, response) => {
			response.statusCode = 422;
			response.setHeader('content-type', 'application/json');
			response.end(
				JSON.stringify({ error: { code: 'invalid_spec', message: "'expected' is missing" } })
			);
		};
		await expect(createVerifierClient({ baseUrl }).check(spec, 1)).rejects.toThrow(
			"'expected' is missing"
		);
	});

	it('reports a failing service as unavailable', async () => {
		handler = (_request, _body, response) => {
			response.statusCode = 503;
			response.end('down');
		};
		const error = await createVerifierClient({ baseUrl })
			.check(spec, 1)
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(VerifierUnavailableError);
		expect((error as VerifierUnavailableError).reason).toBe('server');
	});

	it('reports a service that does not answer in time as unavailable with reason timeout', async () => {
		handler = () => {
			/* never answers */
		};
		const started = Date.now();
		const error = await createVerifierClient({ baseUrl, timeoutMs: 100 })
			.check(spec, 1)
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(VerifierUnavailableError);
		expect((error as VerifierUnavailableError).reason).toBe('timeout');
		expect(Date.now() - started).toBeLessThan(2000);
	});

	it('reports a service that is not running as unavailable', async () => {
		await new Promise<void>((resolve) => server.close(() => resolve()));
		const error = await createVerifierClient({ baseUrl })
			.check(spec, 1)
			.catch((e: unknown) => e);
		expect(error).toBeInstanceOf(VerifierUnavailableError);
		expect((error as VerifierUnavailableError).reason).toBe('network');
		server = createServer();
	});

	it('does not trust a result of the wrong shape', async () => {
		handler = (_request, _body, response) => {
			response.setHeader('content-type', 'application/json');
			response.end(JSON.stringify({ verdict: 'correct' }));
		};
		await expect(createVerifierClient({ baseUrl }).check(spec, 1)).rejects.toBeInstanceOf(
			VerifierProtocolError
		);
		handler = (_request, _body, response) => response.end('<html>');
		await expect(createVerifierClient({ baseUrl }).check(spec, 1)).rejects.toBeInstanceOf(
			VerifierProtocolError
		);
	});

	it('does not accept a verdict word it does not know', async () => {
		handler = (_request, _body, response) => {
			response.setHeader('content-type', 'application/json');
			response.end(JSON.stringify({ ...correct, verdict: 'passed' }));
		};
		await expect(createVerifierClient({ baseUrl }).check(spec, 1)).rejects.toBeInstanceOf(
			VerifierProtocolError
		);
	});

	it('reads health and the primitive list', async () => {
		handler = (request, _body, response) => {
			response.setHeader('content-type', 'application/json');
			response.end(
				JSON.stringify(
					request.url === '/health'
						? { status: 'ok', engine: 'e', workers: { size: 2, idle: 2, restarts: 0 } }
						: { engine: 'e', primitives: { expression: 'cas', choice: 'key' } }
				)
			);
		};
		const client = createVerifierClient({ baseUrl });
		expect((await client.health()).workers.size).toBe(2);
		expect((await client.primitives()).primitives['choice']).toBe('key');
	});
});
