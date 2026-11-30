import { asRecord } from '../adapters/http';
import type { ProviderKind } from '../types';
import { DiscoveryError, safeGetJson, type SafeFetchOptions } from './net';
import type { RawFacts } from './facts';

export const MODELS_DEV_URL = 'https://models.dev/api.json';
/** The catalogue is about 7 MB; this leaves room to grow and still stops a runaway answer. */
export const MODELS_DEV_MAX_BYTES = 24 * 1024 * 1024;
export const MODELS_DEV_TTL_SECONDS = 24 * 60 * 60;
export const MODELS_DEV_CACHE_KEY = 'models-dev:index:v1';

/** The slice of models.dev that discovery reads, per provider id and model id. */
export interface ModelsDevIndex {
	version: 1;
	fetchedAt: string;
	/** Hostname of a provider's API address to its provider id. */
	hosts: Record<string, string>;
	providers: Record<string, Record<string, RawFacts>>;
}

/** Where the compact index is kept between requests (Redis in the app). */
export interface ModelsDevCache {
	get(): Promise<string | null>;
	set(value: string, ttlSeconds: number): Promise<void>;
}

/** Hosts of providers that models.dev lists without an `api` address. */
const knownHosts: Record<string, string> = {
	'api.openai.com': 'openai',
	'api.mistral.ai': 'mistral',
	'api.anthropic.com': 'anthropic'
};

const number = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;

function readModel(id: string, raw: Record<string, unknown>): RawFacts {
	const facts: RawFacts = {};
	const limit = asRecord(raw.limit);
	const context = number(limit.context);
	const output = number(limit.output);
	if (context !== undefined && Number.isInteger(context)) facts.contextWindow = context;
	if (output !== undefined && Number.isInteger(output)) facts.maxOutput = output;
	const input = asRecord(raw.modalities).input;
	if (Array.isArray(input)) facts.vision = input.includes('image');
	if (typeof raw.tool_call === 'boolean') facts.tools = raw.tool_call;
	if (typeof raw.structured_output === 'boolean') facts.structuredOutput = raw.structured_output;
	// models.dev has no embedding flag: an embedding model says so in its id or its name.
	facts.embeddings =
		/embed/i.test(id) || /embed/i.test(typeof raw.name === 'string' ? raw.name : '');
	const cost = asRecord(raw.cost);
	if (
		typeof cost.input === 'number' &&
		typeof cost.output === 'number' &&
		cost.input >= 0 &&
		cost.output >= 0
	) {
		facts.price = { inputPerMTok: cost.input, outputPerMTok: cost.output };
	}
	return facts;
}

/** Reduces the catalogue to what discovery reads. Anything of a different shape is skipped. */
export function compactModelsDev(raw: unknown, now: Date = new Date()): ModelsDevIndex {
	const hosts: Record<string, string> = { ...knownHosts };
	const providers: Record<string, Record<string, RawFacts>> = {};
	for (const [providerId, entry] of Object.entries(asRecord(raw))) {
		const provider = asRecord(entry);
		if (typeof provider.api === 'string') {
			try {
				hosts[new URL(provider.api).hostname.toLowerCase()] ??= providerId;
			} catch {
				// An address with variables in it (${...}) is not a host to match.
			}
		}
		const models: Record<string, RawFacts> = {};
		for (const [modelId, model] of Object.entries(asRecord(provider.models))) {
			models[modelId] = readModel(modelId, asRecord(model));
		}
		providers[providerId] = models;
	}
	return { version: 1, fetchedAt: now.toISOString(), hosts, providers };
}

/** The models.dev provider id of a provider, or undefined when the base URL is not known. */
export function modelsDevProviderId(
	kind: ProviderKind,
	baseUrl: string | null,
	index: ModelsDevIndex
): string | undefined {
	if (kind === 'mistral') return 'mistral';
	if (kind === 'anthropic') return 'anthropic';
	if (!baseUrl) return undefined;
	try {
		return index.hosts[new URL(baseUrl).hostname.toLowerCase()];
	} catch {
		return undefined;
	}
}

export type ModelsDevLookup =
	| { status: 'found'; facts: RawFacts }
	| { status: 'no_match' }
	| { status: 'failed'; code: string };

export interface ModelsDevSource {
	lookup(kind: ProviderKind, baseUrl: string | null, model: string): Promise<ModelsDevLookup>;
}

export interface ModelsDevOptions {
	cache?: ModelsDevCache;
	fetchOptions?: SafeFetchOptions;
	ttlSeconds?: number;
	url?: string;
	now?: () => Date;
}

/**
 * The public catalogue at models.dev, cached for a day. The request is a plain GET with an
 * Accept header: no key, no cookie, no query and nothing about the instance or its people.
 * A failure is a result, never an exception.
 */
export function createModelsDevSource(options: ModelsDevOptions = {}): ModelsDevSource {
	const ttl = options.ttlSeconds ?? MODELS_DEV_TTL_SECONDS;
	let inflight: Promise<ModelsDevIndex> | undefined;

	async function load(): Promise<ModelsDevIndex> {
		try {
			const cached = await options.cache?.get();
			if (cached) {
				const parsed = JSON.parse(cached) as ModelsDevIndex;
				if (parsed.version === 1 && parsed.providers) return parsed;
			}
		} catch {
			// A broken cache entry is fetched again.
		}
		const raw = await safeGetJson(
			options.url ?? MODELS_DEV_URL,
			{ accept: 'application/json' },
			{
				maxBytes: MODELS_DEV_MAX_BYTES,
				timeoutMs: 30_000,
				...options.fetchOptions,
				allowPrivate: false
			}
		);
		const index = compactModelsDev(raw, options.now?.());
		try {
			await options.cache?.set(JSON.stringify(index), ttl);
		} catch {
			// The answer is good without the cache.
		}
		return index;
	}

	return {
		async lookup(kind, baseUrl, model) {
			try {
				inflight ??= load().finally(() => {
					inflight = undefined;
				});
				const index = await inflight;
				const providerId = modelsDevProviderId(kind, baseUrl, index);
				const models = providerId ? index.providers[providerId] : undefined;
				if (!models) return { status: 'no_match' };
				const lower = model.toLowerCase();
				const key =
					model in models ? model : Object.keys(models).find((id) => id.toLowerCase() === lower);
				return key === undefined
					? { status: 'no_match' }
					: { status: 'found', facts: models[key]! };
			} catch (error) {
				return {
					status: 'failed',
					code: error instanceof DiscoveryError ? error.code : 'malformed'
				};
			}
		}
	};
}
