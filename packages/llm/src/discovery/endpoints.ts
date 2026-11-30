import { defaultBaseUrls } from '../adapters';
import { defaultAnthropicVersion } from '../adapters/anthropic';
import { asRecord, joinUrl } from '../adapters/http';
import type { ProviderKind } from '../types';
import { DiscoveryError, safeGetJson, type SafeFetchOptions } from './net';
import type { RawFacts } from './facts';

export interface EndpointModel {
	id: string;
	facts: RawFacts;
}

const positiveInt = (value: unknown): number | undefined =>
	typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;

const flag = (value: unknown): boolean | undefined =>
	typeof value === 'boolean' ? value : undefined;

const strings = (value: unknown): string[] | undefined =>
	Array.isArray(value)
		? value.filter((entry): entry is string => typeof entry === 'string')
		: undefined;

function put<K extends keyof RawFacts>(facts: RawFacts, name: K, value: RawFacts[K] | undefined) {
	if (value !== undefined) facts[name] = value;
}

/**
 * Mistral: GET {base}/models. A card holds `max_context_length` and `capabilities` with
 * booleans (`completion_chat`, `function_calling`, `vision`, `embedding`, ...). It has no
 * output limit, no structured-output flag and no price.
 */
export function readMistralCard(card: Record<string, unknown>): RawFacts {
	const facts: RawFacts = {};
	const capabilities = asRecord(card.capabilities);
	put(facts, 'contextWindow', positiveInt(card.max_context_length));
	put(facts, 'vision', flag(capabilities.vision));
	put(facts, 'tools', flag(capabilities.function_calling));
	put(facts, 'embeddings', flag(capabilities.embedding));
	put(
		facts,
		'structuredOutput',
		flag(capabilities.structured_outputs) ?? flag(capabilities.structured_output)
	);
	return facts;
}

/**
 * Anthropic: GET {base}/v1/models. A card holds `max_input_tokens`, `max_tokens` and
 * `capabilities.{image_input,structured_outputs}.supported`. It has no tool flag and no price.
 */
export function readAnthropicCard(card: Record<string, unknown>): RawFacts {
	const facts: RawFacts = {};
	const capabilities = asRecord(card.capabilities);
	put(facts, 'contextWindow', positiveInt(card.max_input_tokens));
	put(facts, 'maxOutput', positiveInt(card.max_tokens));
	put(facts, 'vision', flag(asRecord(capabilities.image_input).supported));
	put(facts, 'structuredOutput', flag(asRecord(capabilities.structured_outputs).supported));
	return facts;
}

const perMillion = (value: unknown): number | undefined => {
	const dollars = typeof value === 'string' ? Number(value) : value;
	if (typeof dollars !== 'number' || !Number.isFinite(dollars) || dollars < 0) return undefined;
	return Math.round(dollars * 1e6 * 1e6) / 1e6;
};

/**
 * OpenAI-compatible: GET {base}/models. The plain format holds only ids. Servers that say more
 * do it in their own words: OpenRouter (`context_length`, `pricing` in dollars per token as
 * strings, `architecture`, `supported_parameters`, `top_provider`) and vLLM (`max_model_len`).
 */
export function readCompatibleCard(card: Record<string, unknown>): RawFacts {
	const facts: RawFacts = {};
	const architecture = asRecord(card.architecture);
	const inputs = strings(architecture.input_modalities);
	const outputs = strings(architecture.output_modalities);
	const parameters = strings(card.supported_parameters);
	const pricing = asRecord(card.pricing);
	put(facts, 'contextWindow', positiveInt(card.context_length) ?? positiveInt(card.max_model_len));
	put(facts, 'maxOutput', positiveInt(asRecord(card.top_provider).max_completion_tokens));
	if (inputs) facts.vision = inputs.includes('image');
	if (outputs) facts.embeddings = outputs.includes('embeddings');
	if (parameters) {
		facts.tools = parameters.includes('tools');
		facts.structuredOutput =
			parameters.includes('structured_outputs') || parameters.includes('response_format');
	}
	const input = perMillion(pricing.prompt);
	const output = perMillion(pricing.completion);
	if (input !== undefined && output !== undefined)
		facts.price = { inputPerMTok: input, outputPerMTok: output };
	return facts;
}

export interface EndpointSettings {
	kind: ProviderKind;
	baseUrl: string | null;
	apiKey: string;
}

/** The address of the provider's model list. */
export function modelsUrl(kind: ProviderKind, baseUrl: string | null): string {
	const base = baseUrl ?? defaultBaseUrls[kind];
	if (!base) throw new DiscoveryError('blocked_url');
	return joinUrl(base, kind === 'anthropic' ? 'v1/models' : 'models');
}

const MAX_PAGES = 5;

/**
 * Asks the provider's own endpoint for its models. The key goes to that endpoint only.
 * Throws a DiscoveryError.
 */
export async function listEndpointModels(
	settings: EndpointSettings,
	options: SafeFetchOptions = {}
): Promise<EndpointModel[]> {
	const url = modelsUrl(settings.kind, settings.baseUrl);
	const headers: Record<string, string> =
		settings.kind === 'anthropic'
			? {
					'x-api-key': settings.apiKey,
					'anthropic-version': defaultAnthropicVersion,
					accept: 'application/json'
				}
			: { authorization: `Bearer ${settings.apiKey}`, accept: 'application/json' };
	const models: EndpointModel[] = [];
	let afterId: string | undefined;
	for (let page = 0; page < MAX_PAGES; page += 1) {
		const address =
			settings.kind === 'anthropic'
				? `${url}?limit=1000${afterId ? `&after_id=${encodeURIComponent(afterId)}` : ''}`
				: url;
		const body = asRecord(await safeGetJson(address, headers, options));
		const list = Array.isArray(body.data)
			? body.data
			: Array.isArray(body.models)
				? body.models
				: undefined;
		if (!list) throw new DiscoveryError('malformed');
		for (const item of list) {
			const card = asRecord(item);
			if (typeof card.id !== 'string' || card.id === '') continue;
			models.push({
				id: card.id,
				facts:
					settings.kind === 'mistral'
						? readMistralCard(card)
						: settings.kind === 'anthropic'
							? readAnthropicCard(card)
							: readCompatibleCard(card)
			});
		}
		if (settings.kind !== 'anthropic' || body.has_more !== true || typeof body.last_id !== 'string')
			break;
		afterId = body.last_id;
	}
	return models;
}
