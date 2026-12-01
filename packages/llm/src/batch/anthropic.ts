import {
	anthropicBody,
	defaultAnthropicVersion,
	readAnthropicMessage
} from '../adapters/anthropic';
import {
	asRecord,
	joinUrl,
	postJson,
	readJson,
	readJsonLines,
	send,
	type HttpOptions
} from '../adapters/http';
import {
	ProviderError,
	type BatchApi,
	type BatchItem,
	type BatchItemResult,
	type BatchState
} from '../types';

export interface AnthropicBatchConfig {
	baseUrl: string;
	apiKey: string;
	http: HttpOptions;
}

function resultOf(raw: unknown): BatchItemResult | undefined {
	const line = asRecord(raw);
	const customId = typeof line.custom_id === 'string' ? line.custom_id : undefined;
	if (customId === undefined) return undefined;
	const result = asRecord(line.result);
	switch (result.type) {
		case 'succeeded':
			try {
				return { customId, ok: true, response: readAnthropicMessage(result.message) };
			} catch {
				return { customId, ok: false, code: 'malformed_response' };
			}
		case 'expired':
			return { customId, ok: false, code: 'batch_expired' };
		case 'canceled':
			return { customId, ok: false, code: 'batch_failed' };
		default: {
			const error = asRecord(asRecord(result.error).error);
			return {
				customId,
				ok: false,
				code: error.type === 'invalid_request_error' ? 'bad_request' : 'server_error'
			};
		}
	}
}

/**
 * The Message Batches API of Anthropic (docs.anthropic.com, "Batch processing", read
 * 2026-12-01): POST /v1/messages/batches with `requests: [{custom_id, params}]`, where `params`
 * is the body of a Messages call; the batch is polled until `processing_status` is `ended`, and
 * its results are the JSONL lines at `results_url`, each `succeeded`, `errored`, `canceled` or
 * `expired`. At most 100 000 requests or 256 MB per batch, answered within 24 hours.
 */
export class AnthropicBatch implements BatchApi {
	readonly #config: AnthropicBatchConfig;

	constructor(config: AnthropicBatchConfig) {
		this.#config = config;
	}

	#headers(version?: string): Record<string, string> {
		return {
			'x-api-key': this.#config.apiKey,
			'anthropic-version': version ?? defaultAnthropicVersion
		};
	}

	async submit(items: BatchItem[], signal?: AbortSignal): Promise<string> {
		const version = items[0]?.request.extra?.anthropicVersion;
		const response = await postJson(
			this.#config.http,
			joinUrl(this.#config.baseUrl, 'v1/messages/batches'),
			this.#headers(version),
			{
				requests: items.map((item) => ({
					custom_id: item.customId,
					params: anthropicBody(item.request)
				}))
			},
			signal
		);
		const id = asRecord(await readJson(response)).id;
		if (typeof id !== 'string') throw new ProviderError('malformed_response', response.status);
		return id;
	}

	async check(batchId: string, signal?: AbortSignal): Promise<BatchState> {
		const response = await send(
			this.#config.http,
			joinUrl(this.#config.baseUrl, `v1/messages/batches/${encodeURIComponent(batchId)}`),
			{ method: 'GET', headers: this.#headers() },
			signal
		);
		const batch = asRecord(await readJson(response));
		if (batch.processing_status !== 'ended') return { state: 'pending' };
		// The key goes only to the provider's own host, whatever `results_url` says.
		const own = new URL(this.#config.baseUrl).origin;
		const url =
			typeof batch.results_url === 'string' && batch.results_url.startsWith(`${own}/`)
				? batch.results_url
				: joinUrl(
						this.#config.baseUrl,
						`v1/messages/batches/${encodeURIComponent(batchId)}/results`
					);
		const results = await send(
			this.#config.http,
			url,
			{ method: 'GET', headers: this.#headers() },
			signal
		);
		const lines = await readJsonLines(results);
		return {
			state: 'ended',
			results: lines.map(resultOf).filter((line): line is BatchItemResult => line !== undefined)
		};
	}
}
