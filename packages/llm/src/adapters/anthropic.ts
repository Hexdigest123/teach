import { readSse } from '../sse';
import {
	ProviderError,
	type FinishReason,
	type Message,
	type ModelRequest,
	type ModelResponse,
	type ProviderAdapter,
	type StreamEvent,
	type Usage
} from '../types';
import { anthropicSchema } from './anthropic-schema';
import { asNumber, asRecord, joinUrl, postJson, readJson, type HttpOptions } from './http';

export interface AnthropicConfig {
	baseUrl: string;
	apiKey: string;
	http: HttpOptions;
}

export const defaultAnthropicVersion = '2023-06-01';

function toWireMessage(message: Message): Record<string, unknown> {
	if (typeof message.content === 'string') return { role: message.role, content: message.content };
	return {
		role: message.role,
		content: message.content.map((part) =>
			part.type === 'text'
				? { type: 'text', text: part.text }
				: {
						type: 'image',
						source: { type: 'base64', media_type: part.mediaType, data: part.dataBase64 }
					}
		)
	};
}

function finishReason(raw: unknown): FinishReason {
	if (raw === 'end_turn' || raw === 'stop_sequence') return 'stop';
	if (raw === 'max_tokens') return 'length';
	return 'other';
}

/** The body of one Messages call, live or as the `params` of a batch request. */
export function anthropicBody(request: ModelRequest, stream = false): Record<string, unknown> {
	const body: Record<string, unknown> = {
		model: request.model,
		max_tokens: request.maxTokens,
		messages: request.messages.map(toWireMessage)
	};
	if (request.system) body.system = request.system;
	if (request.temperature !== undefined) body.temperature = request.temperature;
	if (request.jsonSchema) {
		body.output_config = {
			format: { type: 'json_schema', schema: anthropicSchema(request.jsonSchema.schema) }
		};
	}
	if (stream) body.stream = true;
	return body;
}

/** Reads a message, from a live response or from a succeeded result of a batch. */
export function readAnthropicMessage(raw: unknown, status?: number): ModelResponse {
	const json = asRecord(raw);
	if (!Array.isArray(json.content)) throw new ProviderError('malformed_response', status);
	const text = json.content
		.map((block) => {
			const record = asRecord(block);
			return record.type === 'text' && typeof record.text === 'string' ? record.text : '';
		})
		.join('');
	const usage = asRecord(json.usage);
	return {
		text,
		usage: {
			inputTokens: asNumber(usage.input_tokens),
			outputTokens: asNumber(usage.output_tokens)
		},
		finishReason: finishReason(json.stop_reason)
	};
}

/**
 * The Messages API: POST {base}/v1/messages with `x-api-key` and `anthropic-version`.
 * Structured output uses `output_config.format` (json_schema), which returns the JSON in
 * the text block. A system prompt is a top-level field, usage counts input and output.
 */
export class AnthropicAdapter implements ProviderAdapter {
	readonly kind = 'anthropic' as const;
	readonly #config: AnthropicConfig;

	constructor(config: AnthropicConfig) {
		this.#config = config;
	}

	#body(request: ModelRequest, stream: boolean): Record<string, unknown> {
		return anthropicBody(request, stream);
	}

	#post(request: ModelRequest, stream: boolean, signal?: AbortSignal): Promise<Response> {
		return postJson(
			this.#config.http,
			joinUrl(this.#config.baseUrl, 'v1/messages'),
			{
				'x-api-key': this.#config.apiKey,
				'anthropic-version': request.extra?.anthropicVersion ?? defaultAnthropicVersion
			},
			this.#body(request, stream),
			signal
		);
	}

	async complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
		const response = await this.#post(request, false, signal);
		return readAnthropicMessage(await readJson(response), response.status);
	}

	async *stream(request: ModelRequest, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
		const response = await this.#post(request, true, signal);
		if (!response.body) throw new ProviderError('malformed_response', response.status);
		const usage: Usage = { inputTokens: 0, outputTokens: 0 };
		let reason: FinishReason = 'other';
		try {
			for await (const message of readSse(response.body)) {
				let event: Record<string, unknown>;
				try {
					event = asRecord(JSON.parse(message.data));
				} catch {
					throw new ProviderError('malformed_response', response.status);
				}
				const type = message.event ?? event.type;
				if (type === 'message_start') {
					const start = asRecord(asRecord(event.message).usage);
					usage.inputTokens = asNumber(start.input_tokens);
					usage.outputTokens = asNumber(start.output_tokens);
				} else if (type === 'content_block_delta') {
					const delta = asRecord(event.delta);
					if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
						yield { type: 'text', delta: delta.text };
					}
				} else if (type === 'message_delta') {
					// The counts of message_delta are cumulative, not increments.
					const counts = asRecord(event.usage);
					if ('input_tokens' in counts) usage.inputTokens = asNumber(counts.input_tokens);
					if ('output_tokens' in counts) usage.outputTokens = asNumber(counts.output_tokens);
					reason = finishReason(asRecord(event.delta).stop_reason);
				} else if (type === 'error') {
					const kind = asRecord(event.error).type;
					throw new ProviderError(kind === 'rate_limit_error' ? 'rate_limited' : 'server_error');
				} else if (type === 'message_stop') {
					break;
				}
			}
		} catch (error) {
			if (error instanceof ProviderError) throw error;
			throw new ProviderError(signal?.aborted ? 'aborted' : 'network');
		}
		yield { type: 'done', usage, finishReason: reason };
	}
}
