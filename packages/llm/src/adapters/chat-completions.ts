import { readSse } from '../sse';
import {
	ProviderError,
	type EmbeddingRequest,
	type EmbeddingResponse,
	type FinishReason,
	type Message,
	type ModelRequest,
	type ModelResponse,
	type ProviderAdapter,
	type ProviderKind,
	type StreamEvent,
	type Usage
} from '../types';
import { asNumber, asRecord, joinUrl, postJson, readJson, type HttpOptions } from './http';

export interface ChatCompletionsConfig {
	kind: ProviderKind;
	baseUrl: string;
	apiKey: string;
	http: HttpOptions;
	/** Mistral takes the image as a string, OpenAI as an object with a url. */
	imageAsString: boolean;
	/** OpenAI-compatible servers report usage in a stream only when asked. */
	askForStreamUsage: boolean;
}

function toWireMessage(message: Message, imageAsString: boolean): Record<string, unknown> {
	if (typeof message.content === 'string') return { role: message.role, content: message.content };
	return {
		role: message.role,
		content: message.content.map((part) => {
			if (part.type === 'text') return { type: 'text', text: part.text };
			const url = `data:${part.mediaType};base64,${part.dataBase64}`;
			return { type: 'image_url', image_url: imageAsString ? url : { url } };
		})
	};
}

function finishReason(raw: unknown): FinishReason {
	if (raw === 'stop') return 'stop';
	if (raw === 'length') return 'length';
	return 'other';
}

function readUsage(raw: unknown): Usage {
	const usage = asRecord(raw);
	return {
		inputTokens: asNumber(usage.prompt_tokens),
		outputTokens: asNumber(usage.completion_tokens)
	};
}

/** Message content is a string, or a list of chunks on some servers. */
function contentText(raw: unknown): string {
	if (typeof raw === 'string') return raw;
	if (Array.isArray(raw)) {
		return raw
			.map((chunk) => {
				const record = asRecord(chunk);
				return typeof record.text === 'string' ? record.text : '';
			})
			.join('');
	}
	return '';
}

/** The body of one chat completion, live or as a line of a batch. */
export function chatCompletionsBody(
	request: ModelRequest,
	options: { imageAsString: boolean; stream?: boolean; askForStreamUsage?: boolean }
): Record<string, unknown> {
	const messages: Record<string, unknown>[] = [];
	if (request.system) messages.push({ role: 'system', content: request.system });
	for (const message of request.messages) {
		messages.push(toWireMessage(message, options.imageAsString));
	}
	const body: Record<string, unknown> = {
		model: request.model,
		messages,
		max_tokens: request.maxTokens
	};
	if (request.temperature !== undefined) body.temperature = request.temperature;
	if (request.reasoningEffort) body.reasoning_effort = request.reasoningEffort;
	if (request.jsonSchema) {
		body.response_format = {
			type: 'json_schema',
			json_schema: {
				name: request.jsonSchema.name,
				schema: request.jsonSchema.schema,
				strict: true
			}
		};
	}
	if (options.stream) {
		body.stream = true;
		if (options.askForStreamUsage) body.stream_options = { include_usage: true };
	}
	return body;
}

/** Reads a chat completion, from a live response or from a line of a batch's results. */
export function readChatCompletion(raw: unknown, status?: number): ModelResponse {
	const json = asRecord(raw);
	const choices = json.choices;
	const choice = asRecord(Array.isArray(choices) ? choices[0] : undefined);
	const message = asRecord(choice.message);
	if (!('content' in message)) throw new ProviderError('malformed_response', status);
	return {
		text: contentText(message.content),
		usage: readUsage(json.usage),
		finishReason: finishReason(choice.finish_reason)
	};
}

/**
 * The chat completions wire format of Mistral and of the OpenAI-compatible servers
 * (POST {base}/chat/completions, bearer key, `response_format` json_schema, SSE with a
 * final `[DONE]`).
 */
export class ChatCompletionsAdapter implements ProviderAdapter {
	readonly kind: ProviderKind;
	readonly #config: ChatCompletionsConfig;

	constructor(config: ChatCompletionsConfig) {
		this.kind = config.kind;
		this.#config = config;
	}

	#body(request: ModelRequest, stream: boolean): Record<string, unknown> {
		return chatCompletionsBody(request, {
			imageAsString: this.#config.imageAsString,
			stream,
			askForStreamUsage: this.#config.askForStreamUsage
		});
	}

	#post(request: ModelRequest, stream: boolean, signal?: AbortSignal): Promise<Response> {
		return postJson(
			this.#config.http,
			joinUrl(this.#config.baseUrl, 'chat/completions'),
			{
				authorization: `Bearer ${this.#config.apiKey}`,
				...(stream ? { accept: 'text/event-stream' } : {})
			},
			this.#body(request, stream),
			signal
		);
	}

	/** POST {base}/embeddings with `{model, input}`; the vectors come back in `data[].embedding`. */
	async embed(request: EmbeddingRequest, signal?: AbortSignal): Promise<EmbeddingResponse> {
		const response = await postJson(
			this.#config.http,
			joinUrl(this.#config.baseUrl, 'embeddings'),
			{ authorization: `Bearer ${this.#config.apiKey}` },
			{ model: request.model, input: request.input },
			signal
		);
		const json = asRecord(await readJson(response));
		const data = Array.isArray(json.data) ? json.data.map(asRecord) : [];
		const ordered = [...data].sort((a, b) => asNumber(a.index) - asNumber(b.index));
		const embeddings = ordered.map((row) =>
			Array.isArray(row.embedding) ? row.embedding.map(asNumber) : []
		);
		if (embeddings.length !== request.input.length || embeddings.some((v) => v.length === 0))
			throw new ProviderError('malformed_response', response.status);
		const usage = asRecord(json.usage);
		return {
			embeddings,
			usage: { inputTokens: asNumber(usage.prompt_tokens ?? usage.total_tokens), outputTokens: 0 }
		};
	}

	async complete(request: ModelRequest, signal?: AbortSignal): Promise<ModelResponse> {
		const response = await this.#post(request, false, signal);
		return readChatCompletion(await readJson(response), response.status);
	}

	async *stream(request: ModelRequest, signal?: AbortSignal): AsyncGenerator<StreamEvent> {
		const response = await this.#post(request, true, signal);
		if (!response.body) throw new ProviderError('malformed_response', response.status);
		let usage: Usage = { inputTokens: 0, outputTokens: 0 };
		let reason: FinishReason = 'other';
		try {
			for await (const message of readSse(response.body)) {
				if (message.data.trim() === '[DONE]') break;
				let chunk: Record<string, unknown>;
				try {
					chunk = asRecord(JSON.parse(message.data));
				} catch {
					throw new ProviderError('malformed_response', response.status);
				}
				if (chunk.usage) usage = readUsage(chunk.usage);
				const choice = asRecord(Array.isArray(chunk.choices) ? chunk.choices[0] : undefined);
				const delta = contentText(asRecord(choice.delta).content);
				if (delta) yield { type: 'text', delta };
				if (choice.finish_reason) reason = finishReason(choice.finish_reason);
			}
		} catch (error) {
			if (error instanceof ProviderError) throw error;
			throw new ProviderError(signal?.aborted ? 'aborted' : 'network');
		}
		yield { type: 'done', usage, finishReason: reason };
	}
}
