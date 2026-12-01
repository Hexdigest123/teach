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

/** One request of a batch. The custom id comes back with its result. */
export interface BatchItem {
	customId: string;
	request: ModelRequest;
}

export type BatchItemResult =
	| { customId: string; ok: true; response: ModelResponse }
	| { customId: string; ok: false; code: ProviderErrorCode };

/**
 * Where a submitted batch stands. `ended` holds a result for every request the provider
 * answered; a request without one has failed (it expired or the batch was cancelled).
 */
export type BatchState = { state: 'pending' } | { state: 'ended'; results: BatchItemResult[] };

/** The asynchronous batch endpoint of a provider: half the price, an answer within a day. */
export interface BatchApi {
	/** Submits the requests, all for one model, and returns the provider's id of the batch. */
	submit(items: BatchItem[], signal?: AbortSignal): Promise<string>;
	check(batchId: string, signal?: AbortSignal): Promise<BatchState>;
}

/** One wire format. An adapter knows nothing of budgets, slots or logs. */
export interface ProviderAdapter {
	readonly kind: ProviderKind;
	/** Absent where the provider has no batch endpoint, or the adapter does not speak it. */
	readonly batch?: BatchApi;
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
	/** A request of a batch that the provider did not answer within the batch's time. */
	| 'batch_expired'
	/** A batch that the provider failed or cancelled as a whole. */
	| 'batch_failed'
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
