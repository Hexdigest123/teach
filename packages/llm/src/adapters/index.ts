import { AnthropicAdapter } from './anthropic';
import { ChatCompletionsAdapter } from './chat-completions';
import type { FetchLike } from './http';
import type { ProviderAdapter, ProviderKind } from '../types';

export const defaultBaseUrls = {
	mistral: 'https://api.mistral.ai/v1',
	anthropic: 'https://api.anthropic.com',
	openai_compatible: undefined
} as const satisfies Record<ProviderKind, string | undefined>;

export interface AdapterSettings {
	kind: ProviderKind;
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

/** Builds the adapter of a provider kind. An OpenAI-compatible provider needs a base URL. */
export function createAdapter(settings: AdapterSettings): ProviderAdapter {
	const http = {
		fetch: settings.fetch ?? fetch,
		timeoutMs: settings.timeoutMs ?? defaultTimeoutMs
	};
	const baseUrl = settings.baseUrl ?? defaultBaseUrls[settings.kind];
	if (!baseUrl) throw new Error('An OpenAI-compatible provider needs a base URL');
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
		case 'openai_compatible':
			return new ChatCompletionsAdapter({
				kind: 'openai_compatible',
				baseUrl,
				apiKey: settings.apiKey,
				http,
				imageAsString: false,
				askForStreamUsage: true
			});
	}
}

export type { FetchLike } from './http';
