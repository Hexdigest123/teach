import { describe, expect, it } from 'vitest';
import { createGateway } from './gateway';
import { memoryStore } from './testing';

const prompt = { id: 'ingest.embed-chunks', version: 1 };

function gatewayWith(
	reply: (url: string, body: Record<string, unknown>) => Response,
	kind: 'mistral' | 'anthropic' = 'mistral'
) {
	const requests: {
		url: string;
		headers: Record<string, string>;
		body: Record<string, unknown>;
	}[] = [];
	const store = memoryStore({ slots: { embed: { kind, baseUrl: 'http://embeddings.test/v1' } } });
	const gateway = createGateway({
		store,
		fetch: (url, init) => {
			const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<
				string,
				unknown
			>;
			requests.push({ url, headers: init?.headers as Record<string, string>, body });
			return Promise.resolve(reply(url, body));
		}
	});
	return { gateway, store, requests };
}

describe('embeddings through the gateway', () => {
	it('sends one request for the batch, keeps the order of the input and logs one call', async () => {
		const { gateway, store, requests } = gatewayWith(() =>
			Response.json({
				// Out of order on purpose: the index decides.
				data: [
					{ index: 1, embedding: [0, 1] },
					{ index: 0, embedding: [1, 0] }
				],
				usage: { prompt_tokens: 9 }
			})
		);
		const result = await gateway.embed({ prompt, texts: ['a', 'b'], context: { courseId: 'c' } });
		expect(result).toMatchObject({
			ok: true,
			vectors: [
				[1, 0],
				[0, 1]
			]
		});
		expect(requests).toHaveLength(1);
		expect(requests[0]!.url).toBe('http://embeddings.test/v1/embeddings');
		expect(requests[0]!.body).toEqual({ model: 'stub-model', input: ['a', 'b'] });
		expect(store.calls).toHaveLength(1);
		expect(store.calls[0]).toMatchObject({ role: 'embed', inputTokens: 9, status: 'ok' });
	});

	it('answers a malformed response as a typed failure and logs it', async () => {
		const { gateway, store } = gatewayWith(() => Response.json({ data: [] }));
		const result = await gateway.embed({ prompt, texts: ['a'] });
		expect(result).toMatchObject({
			ok: false,
			reason: 'provider_error',
			code: 'malformed_response'
		});
		expect(store.calls[0]).toMatchObject({ status: 'error' });
	});

	it('says so when the provider has no embeddings call', async () => {
		const { gateway } = gatewayWith(() => Response.json({}), 'anthropic');
		expect(await gateway.embed({ prompt, texts: ['a'] })).toMatchObject({
			ok: false,
			reason: 'slot_misconfigured'
		});
	});

	it('says so when no slot is set', async () => {
		const gateway = createGateway({ store: memoryStore() });
		expect(await gateway.embed({ prompt, texts: ['a'] })).toMatchObject({
			ok: false,
			reason: 'slot_unconfigured'
		});
	});
});
