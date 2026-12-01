import {
	asNumber,
	asRecord,
	codeForStatus,
	joinUrl,
	postJson,
	readJson,
	readJsonLines,
	send,
	type HttpOptions
} from '../adapters/http';
import { chatCompletionsBody, readChatCompletion } from '../adapters/chat-completions';
import {
	ProviderError,
	type BatchApi,
	type BatchItem,
	type BatchItemResult,
	type BatchState
} from '../types';

export interface MistralBatchConfig {
	/** With the version prefix, as for the chat endpoint: `https://api.mistral.ai/v1`. */
	baseUrl: string;
	apiKey: string;
	http: HttpOptions;
	/** Hours after which Mistral gives up on the requests not yet answered (1 to 168). */
	timeoutHours?: number;
	/**
	 * Requests up to this many bytes go inline in the job; a larger batch (page images) is
	 * uploaded as a JSONL file first. Inline batches are limited to fewer than 10 000 requests.
	 */
	inlineLimitBytes?: number;
}

const INLINE_LIMIT_BYTES = 1_000_000;
const INLINE_LIMIT_REQUESTS = 9_000;

/** Job states after which nothing changes any more. */
const finished = new Set(['SUCCESS', 'FAILED', 'TIMEOUT_EXCEEDED', 'CANCELLED']);

function lineResult(raw: unknown): BatchItemResult | undefined {
	const line = asRecord(raw);
	const customId = typeof line.custom_id === 'string' ? line.custom_id : undefined;
	if (customId === undefined) return undefined;
	const response = asRecord(line.response);
	const status = asNumber(response.status_code);
	if (line.error || status !== 200) {
		return {
			customId,
			ok: false,
			code: status >= 400 ? codeForStatus(status) : 'server_error'
		};
	}
	try {
		return { customId, ok: true, response: readChatCompletion(response.body, status) };
	} catch {
		return { customId, ok: false, code: 'malformed_response' };
	}
}

/**
 * The batch API of Mistral (docs.mistral.ai, "Batch Inference", read 2026-12-01): a job with
 * one model and the endpoint `/v1/chat/completions`, its requests inline (`requests`) or in a
 * file uploaded with `purpose=batch`; the job is polled until it is finished, and the answers are
 * the lines of its output file, with the failures in its error file. Each line names the
 * `custom_id` of its request.
 */
export class MistralBatch implements BatchApi {
	readonly #config: MistralBatchConfig;

	constructor(config: MistralBatchConfig) {
		this.#config = config;
	}

	get #auth(): Record<string, string> {
		return { authorization: `Bearer ${this.#config.apiKey}` };
	}

	#url(path: string): string {
		return joinUrl(this.#config.baseUrl, path);
	}

	async #upload(lines: string[], signal?: AbortSignal): Promise<string> {
		const form = new FormData();
		form.append('purpose', 'batch');
		form.append('file', new Blob([lines.join('\n')], { type: 'application/jsonl' }), 'batch.jsonl');
		const response = await send(
			this.#config.http,
			this.#url('files'),
			{ method: 'POST', headers: this.#auth, body: form },
			signal
		);
		const id = asRecord(await readJson(response)).id;
		if (typeof id !== 'string') throw new ProviderError('malformed_response', response.status);
		return id;
	}

	async submit(items: BatchItem[], signal?: AbortSignal): Promise<string> {
		const model = items[0]?.request.model;
		if (model === undefined) throw new Error('A batch needs at least one request');
		const requests = items.map((item) => ({
			custom_id: item.customId,
			body: chatCompletionsBody(item.request, { imageAsString: true })
		}));
		const lines = requests.map((request) => JSON.stringify(request));
		const bytes = lines.reduce((sum, line) => sum + line.length + 1, 0);
		const job: Record<string, unknown> = {
			model,
			endpoint: '/v1/chat/completions',
			timeout_hours: this.#config.timeoutHours ?? 24,
			metadata: { source: 'teach' }
		};
		if (
			bytes <= (this.#config.inlineLimitBytes ?? INLINE_LIMIT_BYTES) &&
			requests.length <= INLINE_LIMIT_REQUESTS
		)
			job.requests = requests;
		else job.input_files = [await this.#upload(lines, signal)];
		const response = await postJson(
			this.#config.http,
			this.#url('batch/jobs'),
			this.#auth,
			job,
			signal
		);
		const id = asRecord(await readJson(response)).id;
		if (typeof id !== 'string') throw new ProviderError('malformed_response', response.status);
		return id;
	}

	async #file(fileId: string, signal?: AbortSignal): Promise<unknown[]> {
		const response = await send(
			this.#config.http,
			this.#url(`files/${encodeURIComponent(fileId)}/content`),
			{ method: 'GET', headers: this.#auth },
			signal
		);
		return readJsonLines(response);
	}

	async check(batchId: string, signal?: AbortSignal): Promise<BatchState> {
		const response = await send(
			this.#config.http,
			this.#url(`batch/jobs/${encodeURIComponent(batchId)}?inline=true`),
			{ method: 'GET', headers: this.#auth },
			signal
		);
		const job = asRecord(await readJson(response));
		const status = typeof job.status === 'string' ? job.status : '';
		if (!finished.has(status)) return { state: 'pending' };
		const lines: unknown[] = [];
		if (Array.isArray(job.outputs)) lines.push(...(job.outputs as unknown[]));
		else if (typeof job.output_file === 'string')
			lines.push(...(await this.#file(job.output_file, signal)));
		if (typeof job.error_file === 'string')
			lines.push(...(await this.#file(job.error_file, signal)));
		const results = new Map<string, BatchItemResult>();
		for (const line of lines) {
			const result = lineResult(line);
			// An answer wins over an error line for the same request.
			if (result && !(results.get(result.customId)?.ok === true))
				results.set(result.customId, result);
		}
		return { state: 'ended', results: [...results.values()] };
	}
}
