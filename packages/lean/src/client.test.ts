/* eslint-disable @typescript-eslint/require-await -- stand-ins for async ports answer at once */
import { describe, expect, it } from 'vitest';
import {
	createLeanClient,
	LeanProtocolError,
	LeanRefusedError,
	LeanUnavailableError
} from './client';
import { engine, statement } from './testing';

const ok = {
	status: 'done',
	finished: true,
	elapsed_ms: 1,
	engine,
	global: [],
	accepted: true,
	reason: 'ok',
	axioms: []
};
const reply =
	(status: number, body: unknown): typeof fetch =>
	async () =>
		new Response(typeof body === 'string' ? body : JSON.stringify(body), {
			status
		});

describe('createLeanClient', () => {
	it('posts the statement and a timeout, and reads the result', async () => {
		let seen: { url: string; body: Record<string, unknown> } | undefined;
		const client = createLeanClient({
			baseUrl: 'http://lean:8003/',
			fetch: (async (url: string, init: RequestInit) => {
				seen = { url, body: JSON.parse(init.body as string) as Record<string, unknown> };
				return new Response(JSON.stringify(ok));
			}) as unknown as typeof fetch
		});
		const result = await client.prove(statement, 'omega', { timeoutMs: 5000 });
		expect(result.accepted).toBe(true);
		expect(seen?.url).toBe('http://lean:8003/v1/prove');
		expect(seen?.body).toMatchObject({ proof: 'omega', timeout_ms: 5000 });
	});
	it('turns a 422 into a refusal with the findings', async () => {
		const client = createLeanClient({
			fetch: reply(422, {
				error: {
					code: 'proof_scan',
					message: 'no',
					findings: [{ code: 'forbidden_word', detail: '`sorry`', line: 1 }]
				}
			})
		});
		await expect(client.prove(statement, 'sorry')).rejects.toMatchObject({
			name: 'LeanRefusedError',
			code: 'proof_scan'
		});
		await expect(client.prove(statement, 'sorry')).rejects.toBeInstanceOf(LeanRefusedError);
	});
	it.each([
		['busy', 503, { error: { code: 'busy', message: 'x' } }],
		['server', 500, { error: { code: 'x', message: 'x' } }]
	])('treats a %s service as unavailable', async (reason, status, body) => {
		const client = createLeanClient({ fetch: reply(status, body) });
		await expect(client.elaborate(statement)).rejects.toMatchObject({
			name: 'LeanUnavailableError',
			reason
		});
	});
	it('treats a refused connection and an answer without JSON as unavailable', async () => {
		const down = createLeanClient({
			fetch: (async () => {
				throw new TypeError('fetch failed');
			}) as unknown as typeof fetch
		});
		await expect(down.elaborate(statement)).rejects.toBeInstanceOf(LeanUnavailableError);
		const html = createLeanClient({ fetch: reply(200, '<html>') });
		await expect(html.elaborate(statement)).rejects.toBeInstanceOf(LeanUnavailableError);
	});
	it('does not trust an answer of another shape', async () => {
		const client = createLeanClient({ fetch: reply(200, { accepted: 'yes' }) });
		await expect(client.prove(statement, 'omega')).rejects.toBeInstanceOf(LeanProtocolError);
	});
});
