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
	switch (settings.kind) {
		case 'anthropic':
			return new AnthropicAdapter({ baseUrl, apiKey: settings.apiKey, http });
		case 'mistral':
			return new ChatCompletionsAdapter({
				kind: 'mistral',
				baseUrl,
				apiKey: settings.apiKey,
				http,
				imageAsString: true,
				askForStreamUsage: false
			});
	}
}

export type { FetchLike } from './http';
