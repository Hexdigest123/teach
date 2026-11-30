import type { ModelRole, ProviderKind } from '@teach/db';

export type { ModelRole, ProviderKind };

export const reasoningEfforts = ['none', 'low', 'medium', 'high'] as const;
export type ReasoningEffort = (typeof reasoningEfforts)[number];

export interface TextPart {
	type: 'text';
	text: string;
}

/** An image for the vision role. The bytes are base64 without a data: prefix. */
export interface ImagePart {
	type: 'image';
	mediaType: string;
	dataBase64: string;
}

export interface Message {
	role: 'user' | 'assistant';
	content: string | (TextPart | ImagePart)[];
}

export interface ModelRequest {
	model: string;
	system?: string;
	messages: Message[];
	maxTokens: number;
	temperature?: number;
	/**
	 * How much a reasoning model thinks before it answers. Sent as `reasoning_effort` by the
	 * chat completions servers; the Anthropic adapter ignores it.
	 */
	reasoningEffort?: ReasoningEffort;
	/** Ask for JSON that follows this JSON Schema. */
	jsonSchema?: { name: string; schema: Record<string, unknown> };
	/** Wire-format switches of a slot, such as the Anthropic API version. */
	extra?: { anthropicVersion?: string };
}

export interface Usage {
	inputTokens: number;
	outputTokens: number;
}

export type FinishReason = 'stop' | 'length' | 'other';

export interface ModelResponse {
	text: string;
	usage: Usage;
	finishReason: FinishReason;
}

export type StreamEvent =
	{ type: 'text'; delta: string } | { type: 'done'; usage: Usage; finishReason: FinishReason };

export interface EmbeddingRequest {
	model: string;
	input: string[];
}

export interface EmbeddingResponse {
	/** One vector per input, in the order of the input. */
	embeddings: number[][];
	usage: Usage;
}

/** One wire format. An adapter knows nothing of budgets, slots or logs. */
export interface ProviderAdapter {
	readonly kind: ProviderKind;
	/** Absent where the wire format has no embeddings call (Anthropic). */
	embed?(request: EmbeddingRequest, signal?: AbortSignal): Promise<EmbeddingResponse>;
	complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse>;
	stream(request: ModelRequest, signal?: AbortSignal): AsyncGenerator<StreamEvent>;
}

export type ProviderErrorCode =
	| 'auth'
	| 'rate_limited'
	| 'bad_request'
	| 'server_error'
	| 'timeout'
	| 'network'
	| 'aborted'
	| 'malformed_response'
	| `http_${number}`;

/**
 * A failure of the provider. The message never holds the response body or a key: providers
 * sometimes echo a part of the key in an error.
 */
export class ProviderError extends Error {
	readonly code: ProviderErrorCode;
	readonly status: number | undefined;

	constructor(code: ProviderErrorCode, status?: number) {
		super(
			status === undefined
				? `The provider failed: ${code}`
				: `The provider failed: ${code} (HTTP ${status})`
		);
		this.name = 'ProviderError';
		this.code = code;
		this.status = status;
	}
}
