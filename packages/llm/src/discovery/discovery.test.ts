import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAdapter } from '../adapters';
import { startMockProvider, type MockProvider } from '../testing';
import { discoverModel } from './discover';
import { listEndpointModels, modelsUrl } from './endpoints';
import { mergeFacts, parseFacts, reconcileFacts, type ModelFacts } from './facts';
import {
	compactModelsDev,
	createModelsDevSource,
	modelsDevProviderId,
	type ModelsDevCache,
	type ModelsDevSource
} from './models-dev';
import { DiscoveryError, assertCallable, isPrivateHost, safeGetJson } from './net';
import excerpt from './fixtures/models-dev-excerpt.json';

const key = 'sk-test-0123456789abcdef';
const publicResolver = () => Promise.resolve(['93.184.216.34']);

/** A catalogue source that counts its calls and answers from the recorded excerpt. */
function recordedSource() {
	const calls: string[] = [];
	const real = createModelsDevSource({
		fetchOptions: {
			resolve: publicResolver,
			fetch: (input, init) => {
				calls.push(input);
				expect(init?.headers).toEqual({ accept: 'application/json' });
				return Promise.resolve(Response.json(excerpt));
			}
		}
	});
	return { calls, source: real };
}

describe('a fact that is merged', () => {
	const current: ModelFacts = {
		contextWindow: { value: 1000, source: 'manual' },
		maxOutput: { value: 500, source: 'models.dev' }
	};

	it('keeps a manual entry against both sources', () => {
		const merged = mergeFacts(current, { contextWindow: 9, maxOutput: 8 }, { contextWindow: 7 });
		expect(merged.contextWindow).toEqual({ value: 1000, source: 'manual' });
		expect(merged.maxOutput).toEqual({ value: 8, source: 'endpoint' });
	});

	it('prefers the endpoint, then models.dev, then what was stored', () => {
		const merged = mergeFacts(
			{
				tools: { value: false, source: 'models.dev' },
				vision: { value: true, source: 'endpoint' }
			},
			{ contextWindow: 5 },
			{ contextWindow: 6, structuredOutput: true }
		);
		expect(merged.contextWindow).toEqual({ value: 5, source: 'endpoint' });
		expect(merged.structuredOutput).toEqual({ value: true, source: 'models.dev' });
		expect(merged.tools).toEqual({ value: false, source: 'models.dev' });
		expect(merged.vision).toEqual({ value: true, source: 'endpoint' });
		expect(merged.price).toBeUndefined();
	});

	it('marks a changed form value manual and keeps the source of an unchanged one', () => {
		const shown: ModelFacts = {
			contextWindow: { value: 8000, source: 'endpoint' },
			price: { value: { inputPerMTok: 1, outputPerMTok: 2 }, source: 'models.dev' },
			vision: { value: true, source: 'models.dev' }
		};
		const saved = reconcileFacts(shown, {
			contextWindow: 8000,
			price: { inputPerMTok: 1, outputPerMTok: 3 },
			tools: true
		});
		expect(saved.contextWindow?.source).toBe('endpoint');
		expect(saved.price).toEqual({ value: { inputPerMTok: 1, outputPerMTok: 3 }, source: 'manual' });
		expect(saved.tools).toEqual({ value: true, source: 'manual' });
		expect(saved.vision).toBeUndefined();
	});

	it('reads stored metadata defensively', () => {
		expect(
			parseFacts({
				contextWindow: { value: -3, source: 'endpoint' },
				maxOutput: { value: 10, source: 'invented' },
				vision: { value: true, source: 'models.dev' },
				extra: 1
			})
		).toEqual({ vision: { value: true, source: 'models.dev' } });
	});
});

describe('the address guard', () => {
	it('knows private hosts', () => {
		for (const host of [
			'localhost',
			'127.0.0.1',
			'10.1.2.3',
			'192.168.0.9',
			'169.254.169.254',
			'[::1]',
			'db',
			'x.internal'
		])
			expect(isPrivateHost(host)).toBe(true);
		expect(isPrivateHost('api.mistral.ai')).toBe(false);
	});

	it('refuses other schemes, logins, private names and names that resolve privately', async () => {
		const call = (address: string, allowPrivate = false, resolve = publicResolver) =>
			assertCallable(new URL(address), { allowPrivate, resolve });
		await expect(call('file:///etc/passwd')).rejects.toMatchObject({ code: 'blocked_url' });
		await expect(call('https://user:pw@example.org/')).rejects.toMatchObject({
			code: 'blocked_url'
		});
		await expect(call('http://127.0.0.1:8080/')).rejects.toMatchObject({ code: 'blocked_url' });
		await expect(call('http://2130706433/')).rejects.toMatchObject({ code: 'blocked_url' });
		await expect(
			call('https://rebind.example.org/', false, () => Promise.resolve(['10.0.0.5']))
		).rejects.toMatchObject({ code: 'blocked_url' });
		await expect(call('http://127.0.0.1:8080/', true)).resolves.toBeUndefined();
		await expect(call('https://example.org/')).resolves.toBeUndefined();
	});

	it('does not follow a redirect into a private range', async () => {
		let hops = 0;
		const fetch = () => {
			hops += 1;
			return Promise.resolve(
				new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest' } })
			);
		};
		await expect(
			safeGetJson('https://example.org/models', {}, { fetch, resolve: publicResolver })
		).rejects.toMatchObject({ code: 'blocked_redirect' });
		expect(hops).toBe(1);
	});

	it('does not send a key to another origin by redirect', async () => {
		const seen: string[] = [];
		const fetch = (input: string) => {
			seen.push(input);
			return Promise.resolve(
				new Response(null, {
					status: 307,
					headers: { location: 'https://other.example.org/models' }
				})
			);
		};
		await expect(
			safeGetJson(
				'https://example.org/models',
				{ authorization: `Bearer ${key}` },
				{ fetch, resolve: publicResolver }
			)
		).rejects.toMatchObject({ code: 'blocked_redirect' });
		expect(seen).toEqual(['https://example.org/models']);
	});

	it('follows a redirect inside one origin, up to a limit', async () => {
		let calls = 0;
		const fetch = (input: string) => {
			calls += 1;
			return Promise.resolve(
				new URL(input).pathname === '/final'
					? Response.json({ ok: true })
					: new Response(null, { status: 301, headers: { location: '/final' } })
			);
		};
		await expect(
			safeGetJson(
				'https://example.org/models',
				{ authorization: 'x' },
				{ fetch, resolve: publicResolver }
			)
		).resolves.toEqual({ ok: true });
		expect(calls).toBe(2);
		const loop = () =>
			Promise.resolve(new Response(null, { status: 302, headers: { location: '/again' } }));
		await expect(
			safeGetJson('https://example.org/', {}, { fetch: loop, resolve: publicResolver })
		).rejects.toMatchObject({ code: 'blocked_redirect' });
	});

	it('stops an answer that is too large, a request that is too slow and a body that is not JSON', async () => {
		const big = () => Promise.resolve(new Response('x'.repeat(2000)));
		await expect(
			safeGetJson(
				'https://example.org/',
				{},
				{ fetch: big, maxBytes: 1000, resolve: publicResolver }
			)
		).rejects.toMatchObject({ code: 'too_large' });
		const slow = (_: string, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
			});
		await expect(
			safeGetJson(
				'https://example.org/',
				{},
				{ fetch: slow, timeoutMs: 20, resolve: publicResolver }
			)
		).rejects.toMatchObject({ code: 'timeout' });
		const html = () => Promise.resolve(new Response('<html>'));
		await expect(
			safeGetJson('https://example.org/', {}, { fetch: html, resolve: publicResolver })
		).rejects.toMatchObject({ code: 'malformed' });
	});

	it('reports a status without the body, which may repeat the key', async () => {
		const denied = () =>
			Promise.resolve(new Response(`Incorrect API key: ${key}`, { status: 401 }));
		const error = await safeGetJson(
			'https://example.org/',
			{},
			{ fetch: denied, resolve: publicResolver }
		).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(DiscoveryError);
		expect((error as DiscoveryError).code).toBe('auth');
		expect(String((error as Error).message)).not.toContain(key);
	});
});

describe.each([
	['mistral', '/v1/models'],
	['anthropic', '/v1/models'],
	['openai_compatible', '/v1/models']
] as const)('the model list of %s', (kind, path) => {
	let mock: MockProvider;
	beforeAll(async () => {
		mock = await startMockProvider(kind);
	});
	afterAll(() => mock.close());
	const list = () =>
		listEndpointModels({ kind, baseUrl: mock.url, apiKey: key }, { allowPrivate: true });
	const last = () => mock.requests[mock.requests.length - 1]!;

	it('is asked at its own address with its own credential', async () => {
		mock.models(
			kind === 'anthropic' ? { data: [], has_more: false } : { object: 'list', data: [] }
		);
		await list();
		expect(last().method).toBe('GET');
		expect(last().path.split('?')[0]).toBe(path);
		if (kind === 'anthropic') {
			expect(last().headers['x-api-key']).toBe(key);
			expect(last().headers['anthropic-version']).toBeTruthy();
			expect(last().headers.authorization).toBeUndefined();
		} else {
			expect(last().headers.authorization).toBe(`Bearer ${key}`);
		}
	});

	it('is read in the format of the kind', async () => {
		if (kind === 'mistral') {
			mock.models({
				object: 'list',
				data: [
					{
						id: 'mistral-large-4',
						object: 'model',
						max_context_length: 1048576,
						capabilities: {
							completion_chat: true,
							function_calling: true,
							vision: true,
							embedding: false
						},
						aliases: ['mistral-large-latest']
					},
					{ id: 'odd', capabilities: 'no', max_context_length: -1 }
				]
			});
			const models = await list();
			expect(models[0]).toEqual({
				id: 'mistral-large-4',
				facts: { contextWindow: 1048576, vision: true, tools: true, embeddings: false }
			});
			expect(models[1]!.facts).toEqual({});
		} else if (kind === 'anthropic') {
			mock.models({
				data: [
					{
						id: 'claude-opus-5-5',
						type: 'model',
						max_input_tokens: 1000000,
						max_tokens: 128000,
						capabilities: {
							image_input: { supported: true },
							structured_outputs: { supported: false }
						}
					}
				],
				has_more: false
			});
			expect((await list())[0]!.facts).toEqual({
				contextWindow: 1000000,
				maxOutput: 128000,
				vision: true,
				structuredOutput: false
			});
		} else {
			mock.models({
				object: 'list',
				data: [
					{ id: 'plain', object: 'model', owned_by: 'me' },
					{
						id: 'vendor/full',
						context_length: 128000,
						architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
						supported_parameters: ['tools', 'structured_outputs'],
						top_provider: { max_completion_tokens: 8192 },
						pricing: { prompt: '0.0000002', completion: '0.0000009' }
					}
				]
			});
			const models = await list();
			expect(models[0]!.facts).toEqual({});
			expect(models[1]!.facts).toEqual({
				contextWindow: 128000,
				maxOutput: 8192,
				vision: true,
				embeddings: false,
				tools: true,
				structuredOutput: true,
				price: { inputPerMTok: 0.2, outputPerMTok: 0.9 }
			});
		}
	});

	it('fails with a code when the endpoint answers an error or something else', async () => {
		mock.models({ status: 401 });
		await expect(list()).rejects.toMatchObject({ code: 'auth' });
		mock.models({ unrelated: true });
		await expect(list()).rejects.toMatchObject({ code: 'malformed' });
		mock.models({ status: 302, location: 'http://169.254.169.254/' });
		await expect(list()).rejects.toMatchObject({ code: 'blocked_redirect' });
	});

	it('refuses a private address that the admin did not approve', async () => {
		mock.models({ data: [] });
		await expect(
			listEndpointModels({ kind, baseUrl: mock.url, apiKey: key }, { resolve: publicResolver })
		).rejects.toMatchObject({ code: 'blocked_url' });
	});
});

describe('the addresses on the wire', () => {
	it('uses the same default base URL for the model list and for chat on Mistral', async () => {
		expect(modelsUrl('mistral', null)).toBe('https://api.mistral.ai/v1/models');
		expect(modelsUrl('anthropic', null)).toBe('https://api.anthropic.com/v1/models');
		expect(() => modelsUrl('openai_compatible', null)).toThrow(DiscoveryError);
		const seen: string[] = [];
		const adapter = createAdapter({
			kind: 'mistral',
			baseUrl: null,
			apiKey: key,
			fetch: (input) => {
				seen.push(input);
				return Promise.resolve(
					Response.json({
						choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }],
						usage: { prompt_tokens: 1, completion_tokens: 1 }
					})
				);
			}
		});
		await adapter.complete({
			model: 'm',
			messages: [{ role: 'user', content: 'x' }],
			maxTokens: 5
		});
		expect(seen).toEqual(['https://api.mistral.ai/v1/chat/completions']);
	});
});

describe('models.dev', () => {
	it('is read from a recorded excerpt of its real shape', () => {
		const index = compactModelsDev(excerpt, new Date('2026-11-30T00:00:00Z'));
		expect(index.providers.mistral!['mistral-large-4']).toEqual({
			contextWindow: 1048576,
			maxOutput: 262144,
			vision: true,
			tools: true,
			structuredOutput: true,
			embeddings: false,
			price: { inputPerMTok: 0.7, outputPerMTok: 2.1 }
		});
		expect(index.providers.mistral!['mistral-embed']!.embeddings).toBe(true);
		expect(index.providers.anthropic!['claude-opus-5-5']!.price).toEqual({
			inputPerMTok: 4,
			outputPerMTok: 20
		});
		expect(index.hosts['openrouter.ai']).toBe('openrouter');
		expect(index.hosts['api.openai.com']).toBe('openai');
		expect(modelsDevProviderId('openai_compatible', 'https://openrouter.ai/api/v1', index)).toBe(
			'openrouter'
		);
		expect(
			modelsDevProviderId('openai_compatible', 'http://localhost:1234/v1', index)
		).toBeUndefined();
		expect(compactModelsDev('nonsense').providers).toEqual({});
	});

	it('is fetched without credential or user data, then cached', async () => {
		const stored = new Map<string, { value: string; ttl: number }>();
		const cache: ModelsDevCache = {
			get: () => Promise.resolve(stored.get('k')?.value ?? null),
			set: (value, ttl) => {
				stored.set('k', { value, ttl });
				return Promise.resolve();
			}
		};
		const requests: { url: string; init?: RequestInit }[] = [];
		const options = {
			cache,
			fetchOptions: {
				resolve: publicResolver,
				fetch: (url: string, init?: RequestInit) => {
					requests.push({ url, init });
					return Promise.resolve(Response.json(excerpt));
				}
			}
		};
		const first = createModelsDevSource(options);
		expect(await first.lookup('mistral', null, 'mistral-large-4')).toMatchObject({
			status: 'found'
		});
		expect(requests).toHaveLength(1);
		expect(requests[0]!.url).toBe('https://models.dev/api.json');
		expect(requests[0]!.init?.headers).toEqual({ accept: 'application/json' });
		expect(requests[0]!.init?.body).toBeUndefined();
		expect(JSON.stringify(requests)).not.toContain(key);
		expect(stored.get('k')!.ttl).toBe(86400);
		// A second instance, as after a restart, reads the cache and does not fetch.
		const second = createModelsDevSource(options);
		expect(await second.lookup('anthropic', null, 'claude-opus-5-5')).toMatchObject({
			status: 'found'
		});
		expect(await second.lookup('anthropic', null, 'nothing')).toEqual({ status: 'no_match' });
		expect(requests).toHaveLength(1);
	});

	it('is a visible state, not an exception, when it fails', async () => {
		const down = createModelsDevSource({
			fetchOptions: { resolve: publicResolver, fetch: () => Promise.reject(new Error('offline')) }
		});
		expect(await down.lookup('mistral', null, 'x')).toEqual({ status: 'failed', code: 'network' });
	});
});

describe('discovering a model', () => {
	const base = { baseUrl: 'http://127.0.0.1:1/v1', apiKey: key } as const;
	let mock: MockProvider;
	beforeAll(async () => {
		mock = await startMockProvider('mistral');
	});
	afterAll(() => mock.close());

	function services(source: ModelsDevSource) {
		return { modelsDev: source, fetchOptions: { allowPrivate: true } };
	}
	const asked = () => {
		const calls: string[] = [];
		const source: ModelsDevSource = {
			lookup: (kind, baseUrl, model) => {
				calls.push(model);
				return Promise.resolve({
					status: 'found',
					facts: {
						contextWindow: 111,
						maxOutput: 222,
						structuredOutput: true,
						price: { inputPerMTok: 1, outputPerMTok: 2 }
					}
				});
			}
		};
		return { calls, source };
	};

	it('does not ask models.dev when the endpoint supplies everything', async () => {
		mock.models({ object: 'list', data: [{ id: 'all', max_context_length: 5 }] });
		const { calls, source } = asked();
		const complete = {
			modelsDev: source,
			fetchOptions: { allowPrivate: true }
		};
		// A mistral card never holds every fact, so use a server that reports them all.
		const full = await startMockProvider('openai_compatible');
		full.models({
			data: [
				{
					id: 'all',
					context_length: 10,
					architecture: { input_modalities: ['text'], output_modalities: ['text'] },
					supported_parameters: ['tools'],
					top_provider: { max_completion_tokens: 3 },
					pricing: { prompt: '0.000001', completion: '0.000002' }
				}
			]
		});
		const result = await discoverModel(complete, {
			kind: 'openai_compatible',
			baseUrl: full.url,
			apiKey: key,
			model: 'all'
		});
		await full.close();
		expect(calls).toEqual([]);
		expect(result.modelsDev).toEqual({ status: 'not_needed' });
		expect(Object.values(result.facts).every((fact) => fact.source === 'endpoint')).toBe(true);
		expect(result.facts.price?.value).toEqual({ inputPerMTok: 1, outputPerMTok: 2 });
	});

	it('asks models.dev for the gaps only, and marks each source', async () => {
		mock.models({
			data: [
				{
					id: 'part',
					max_context_length: 5,
					capabilities: { vision: true, function_calling: false }
				}
			]
		});
		const { calls, source } = asked();
		const result = await discoverModel(services(source), {
			kind: 'mistral',
			...base,
			baseUrl: mock.url,
			model: 'part'
		});
		expect(calls).toEqual(['part']);
		expect(result.modelsDev).toEqual({ status: 'used' });
		expect(result.facts.contextWindow).toEqual({ value: 5, source: 'endpoint' });
		expect(result.facts.vision).toEqual({ value: true, source: 'endpoint' });
		expect(result.facts.tools).toEqual({ value: false, source: 'endpoint' });
		expect(result.facts.maxOutput).toEqual({ value: 222, source: 'models.dev' });
		expect(result.facts.price?.source).toBe('models.dev');
		expect(result.models).toEqual(['part']);
	});

	it('never overwrites a manual entry on a refresh', async () => {
		mock.models({ data: [{ id: 'part', max_context_length: 5 }] });
		const { source } = asked();
		const current: ModelFacts = {
			contextWindow: { value: 42, source: 'manual' },
			maxOutput: { value: 7, source: 'manual' }
		};
		const result = await discoverModel(services(source), {
			kind: 'mistral',
			...base,
			baseUrl: mock.url,
			model: 'part',
			current
		});
		expect(result.facts.contextWindow).toEqual({ value: 42, source: 'manual' });
		expect(result.facts.maxOutput).toEqual({ value: 7, source: 'manual' });
		expect(result.facts.structuredOutput?.source).toBe('models.dev');
	});

	it('does not ask for what is all manual', async () => {
		mock.models({ data: [{ id: 'part' }] });
		const { calls, source } = asked();
		const manual = Object.fromEntries(
			['contextWindow', 'maxOutput', 'vision', 'tools', 'structuredOutput', 'embeddings'].map(
				(name) => [
					name,
					{ value: name === 'contextWindow' || name === 'maxOutput' ? 9 : true, source: 'manual' }
				]
			)
		) as ModelFacts;
		manual.price = { value: { inputPerMTok: 0, outputPerMTok: 0 }, source: 'manual' };
		await discoverModel(services(source), {
			kind: 'mistral',
			...base,
			baseUrl: mock.url,
			model: 'part',
			current: manual
		});
		expect(calls).toEqual([]);
	});

	it('survives a catalogue that is down: the endpoint facts stay and the state says so', async () => {
		mock.models({ data: [{ id: 'part', max_context_length: 5 }] });
		const down: ModelsDevSource = {
			lookup: () => Promise.resolve({ status: 'failed', code: 'timeout' })
		};
		const result = await discoverModel(services(down), {
			kind: 'mistral',
			...base,
			baseUrl: mock.url,
			model: 'part'
		});
		expect(result.modelsDev).toEqual({ status: 'failed', code: 'timeout' });
		expect(result.facts.contextWindow).toEqual({ value: 5, source: 'endpoint' });
		expect(result.facts.maxOutput).toBeUndefined();
	});

	it('survives an endpoint that is down: models.dev fills in and the state says so', async () => {
		mock.models({ status: 500 });
		const { source } = asked();
		const result = await discoverModel(services(source), {
			kind: 'mistral',
			...base,
			baseUrl: mock.url,
			model: 'part'
		});
		expect(result.endpoint).toEqual({ status: 'failed', code: 'server_error' });
		expect(result.models).toEqual([]);
		expect(result.facts.contextWindow).toEqual({ value: 111, source: 'models.dev' });
	});

	it('lets models.dev only fill gaps, not replace what the provider gave earlier, when the endpoint is down', async () => {
		mock.models({ status: 500 });
		const { source } = asked();
		const current: ModelFacts = { contextWindow: { value: 5, source: 'endpoint' } };
		const result = await discoverModel(services(source), {
			kind: 'mistral',
			...base,
			baseUrl: mock.url,
			model: 'part',
			current
		});
		expect(result.facts.contextWindow).toEqual({ value: 5, source: 'endpoint' });
		expect(result.facts.maxOutput).toEqual({ value: 222, source: 'models.dev' });
	});

	it('lists the models without asking for facts when no model is chosen', async () => {
		mock.models({ data: [{ id: 'a' }, { id: 'b' }] });
		const { calls, source } = asked();
		const result = await discoverModel(services(source), {
			kind: 'mistral',
			...base,
			baseUrl: mock.url,
			model: ''
		});
		expect(result.models).toEqual(['a', 'b']);
		expect(calls).toEqual([]);
	});

	it('never puts the key in a result', async () => {
		mock.models({ status: 401 });
		const { source } = asked();
		const result = await discoverModel(services(source), {
			kind: 'mistral',
			...base,
			baseUrl: mock.url,
			model: 'x'
		});
		expect(JSON.stringify(result)).not.toContain(key);
	});
});

describe('the recorded models.dev source in use', () => {
	it('fills the gaps of a Mistral model from the excerpt', async () => {
		const { calls, source } = recordedSource();
		const mock = await startMockProvider('mistral');
		mock.models({
			data: [{ id: 'mistral-large-4', max_context_length: 1048576, capabilities: { vision: true } }]
		});
		const result = await discoverModel(
			{ modelsDev: source, fetchOptions: { allowPrivate: true } },
			{ kind: 'mistral', baseUrl: mock.url, apiKey: key, model: 'mistral-large-4' }
		);
		await mock.close();
		expect(calls).toEqual(['https://models.dev/api.json']);
		expect(result.facts.maxOutput).toEqual({ value: 262144, source: 'models.dev' });
		expect(result.facts.contextWindow?.source).toBe('endpoint');
	});
});
