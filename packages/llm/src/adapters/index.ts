import { AnthropicBatch } from '../batch/anthropic';
import { MistralBatch } from '../batch/mistral';
import { AnthropicAdapter } from './anthropic';
import { ChatCompletionsAdapter } from './chat-completions';
import type { FetchLike } from './http';
import type { ProviderAdapter, ProviderKind } from '../types';

export const defaultBaseUrls = {
	mistral: 'https://api.mistral.ai/v1',
	anthropic: 'https://api.anthropic.com'
} as const satisfies Record<ProviderKind, string>;

export interface AdapterSettings {
	kind: ProviderKind;
	/** Null for the hosted address; only tests point an adapter elsewhere. */
	baseUrl: string | null;
	apiKey: string;
	fetch?: FetchLike;
	timeoutMs?: number;
}

/**
 * A call that does not stream gets its headers only once the whole answer is written, and a
 * reasoning model can think for minutes before a long JSON answer: two minutes cut off Mistral
 * Large 4 drafting the skills of a real course.
 */
export const defaultTimeoutMs = 600_000;

/** Builds the adapter of a provider kind. */
export function createAdapter(settings: AdapterSettings): ProviderAdapter {
	const http = {
		fetch: settings.fetch ?? fetch,
		timeoutMs: settings.timeoutMs ?? defaultTimeoutMs
	};
	const baseUrl = settings.baseUrl ?? defaultBaseUrls[settings.kind];
	// A batch call is a submission, an upload or a poll: never as long as a reasoning model's answer.
	const batchHttp = { fetch: http.fetch, timeoutMs: Math.min(http.timeoutMs, 300_000) };
	switch (settings.kind) {
		case 'anthropic':
			return Object.assign(new AnthropicAdapter({ baseUrl, apiKey: settings.apiKey, http }), {
				batch: new AnthropicBatch({ baseUrl, apiKey: settings.apiKey, http: batchHttp })
			});
		case 'mistral':
			return Object.assign(
				new ChatCompletionsAdapter({
					kind: 'mistral',
					baseUrl,
					apiKey: settings.apiKey,
					http,
					imageAsString: true,
					askForStreamUsage: false
				}),
				{ batch: new MistralBatch({ baseUrl, apiKey: settings.apiKey, http: batchHttp }) }
			);
	}
}

export type { FetchLike } from './http';
