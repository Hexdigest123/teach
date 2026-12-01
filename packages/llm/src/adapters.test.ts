import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAdapter } from './adapters';
import { anthropicSchema } from './adapters/anthropic-schema';
import { startMockProvider, type MockProvider } from './testing';
import { ProviderError, type ModelRequest, type ProviderKind, type StreamEvent } from './types';

const request: ModelRequest = {
	model: 'some-model',
	system: 'Be brief.',
	messages: [{ role: 'user', content: 'Say hi' }],
	maxTokens: 100,
	jsonSchema: {
		name: 'greeting',
		schema: { type: 'object', properties: { hi: { type: 'string' } }, required: ['hi'] }
	}
};
const key = 'sk-test-0123456789abcdef';
const kinds: ProviderKind[] = ['mistral', 'anthropic'];

describe.each(kinds)('the %s wire format', (kind) => {
	let mock: MockProvider;
	beforeAll(async () => {
		mock = await startMockProvider(kind);
	});
	afterAll(() => mock.close());

	const adapter = () => createAdapter({ kind, baseUrl: mock.url, apiKey: key });
	const last = () => mock.requests[mock.requests.length - 1]!;

	it('sends the documented request and reads text and usage', async () => {
		mock.reply({ text: '{"hi":"there"}', inputTokens: 21, outputTokens: 5 });
		const response = await adapter().complete(request);
		expect(response).toEqual({
			text: '{"hi":"there"}',
			usage: { inputTokens: 21, outputTokens: 5 },
			finishReason: 'stop'
		});

		const sent = last();
		expect(sent.method).toBe('POST');
		expect(sent.body.model).toBe('some-model');
		expect(sent.body.max_tokens).toBe(100);
		if (kind === 'anthropic') {
			expect(sent.path).toBe('/v1/messages');
			expect(sent.headers['x-api-key']).toBe(key);
			expect(sent.headers['anthropic-version']).toBe('2023-06-01');
			expect(sent.headers.authorization).toBeUndefined();
			expect(sent.body.system).toBe('Be brief.');
			expect(sent.body.messages).toEqual([{ role: 'user', content: 'Say hi' }]);
			expect(sent.body.output_config).toEqual({
				format: { type: 'json_schema', schema: request.jsonSchema?.schema }
			});
		} else {
			expect(sent.path).toBe('/v1/chat/completions');
			expect(sent.headers.authorization).toBe(`Bearer ${key}`);
			expect(sent.body.messages).toEqual([
				{ role: 'system', content: 'Be brief.' },
				{ role: 'user', content: 'Say hi' }
			]);
			expect(sent.body.response_format).toEqual({
				type: 'json_schema',
				json_schema: { name: 'greeting', schema: request.jsonSchema?.schema, strict: true }
			});
		}
	});

	it('sends the reasoning effort to a chat completions server and not to Anthropic', async () => {
		mock.reply({ text: '{"hi":"there"}', inputTokens: 1, outputTokens: 1 });
		await adapter().complete({ ...request, reasoningEffort: 'none' });
		expect(last().body.reasoning_effort).toBe(kind === 'anthropic' ? undefined : 'none');
	});

	it('streams text in order and ends with the usage', async () => {
		mock.reply({ text: 'Hello, streaming world', inputTokens: 30, outputTokens: 4, chunks: 4 });
		const events: StreamEvent[] = [];
		for await (const event of adapter().stream({ ...request, jsonSchema: undefined }))
			events.push(event);

		const text = events.flatMap((event) => (event.type === 'text' ? [event.delta] : [])).join('');
		expect(text).toBe('Hello, streaming world');
		expect(events.filter((event) => event.type === 'text').length).toBeGreaterThan(1);
		expect(events.at(-1)).toEqual({
			type: 'done',
			usage: { inputTokens: 30, outputTokens: 4 },
			finishReason: 'stop'
		});
		expect(last().body.stream).toBe(true);
		expect(last().body.stream_options).toBeUndefined();
	});

	it('sends an image in the shape of the provider', async () => {
		mock.reply({ text: 'x' });
		await adapter().complete({
			model: 'm',
			maxTokens: 10,
			messages: [
				{
					role: 'user',
					content: [
						{ type: 'text', text: 'What is this?' },
						{ type: 'image', mediaType: 'image/png', dataBase64: 'QUJD' }
					]
				}
			]
		});
		const content = (last().body.messages as { content: unknown[] }[]).at(-1)?.content;
		const image = content?.[1];
		if (kind === 'anthropic') {
			expect(image).toEqual({
				type: 'image',
				source: { type: 'base64', media_type: 'image/png', data: 'QUJD' }
			});
		} else if (kind === 'mistral') {
			expect(image).toEqual({ type: 'image_url', image_url: 'data:image/png;base64,QUJD' });
		} else {
			expect(image).toEqual({
				type: 'image_url',
				image_url: { url: 'data:image/png;base64,QUJD' }
			});
		}
	});

	it.each([
		[401, 'auth'],
		[429, 'rate_limited'],
		[400, 'bad_request'],
		[503, 'server_error']
	])(
		'turns HTTP %i into %s and never repeats the body, which may echo the key',
		async (status, code) => {
			mock.reply({ text: '', status });
			const error = await adapter()
				.complete(request)
				.catch((caught: unknown) => caught);
			expect(error).toBeInstanceOf(ProviderError);
			expect(error).toMatchObject({ code, status });
			expect((error as Error).message).not.toContain(key);
			expect((error as Error).message).not.toContain('Incorrect API key');
		}
	);

	it('reports an unreachable server as a network error, and a slow one as a timeout', async () => {
		const dead = createAdapter({ kind, baseUrl: 'http://127.0.0.1:1', apiKey: key });
		await expect(dead.complete(request)).rejects.toMatchObject({ code: 'network' });

		const slow = createAdapter({
			kind,
			baseUrl: mock.url,
			apiKey: key,
			timeoutMs: 20,
			fetch: (_, init) =>
				new Promise((_resolve, reject) => {
					init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
				})
		});
		await expect(slow.complete(request)).rejects.toMatchObject({ code: 'timeout' });
	});
});

describe('createAdapter', () => {
	it('uses the hosted address of each provider by default', () => {
		expect(createAdapter({ kind: 'mistral', baseUrl: null, apiKey: key }).kind).toBe('mistral');
		expect(createAdapter({ kind: 'anthropic', baseUrl: null, apiKey: key }).kind).toBe('anthropic');
	});
});

describe('the schema Anthropic is sent', () => {
	it('says the bounds it does not take in the description and keeps the rest', () => {
		const schema = {
			type: 'object',
			properties: {
				minimum: { type: 'integer', minimum: 1, maximum: 6, description: 'The points' },
				name: { type: 'string', minLength: 1, pattern: '^[a-z]+$' },
				hints: {
					type: 'array',
					items: { type: 'string', maxLength: 200 },
					minItems: 1,
					maxItems: 3
				},
				answer: { anyOf: [{ type: 'number', exclusiveMinimum: 0 }, { type: 'null' }] }
			},
			required: ['minimum', 'name', 'hints', 'answer'],
			additionalProperties: false
		};
		expect(anthropicSchema(schema)).toEqual({
			type: 'object',
			properties: {
				minimum: { type: 'integer', description: 'The points (minimum: 1, maximum: 6)' },
				name: { type: 'string', pattern: '^[a-z]+$', description: '(minLength: 1)' },
				hints: {
					type: 'array',
					items: { type: 'string', description: '(maxLength: 200)' },
					minItems: 1,
					description: '(maxItems: 3)'
				},
				answer: {
					anyOf: [{ type: 'number', description: '(exclusiveMinimum: 0)' }, { type: 'null' }]
				}
			},
			required: ['minimum', 'name', 'hints', 'answer'],
			additionalProperties: false
		});
	});
});
