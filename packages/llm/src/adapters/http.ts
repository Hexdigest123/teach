import { ProviderError, type ProviderErrorCode } from '../types';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpOptions {
	fetch: FetchLike;
	/** Per request, until the response headers arrive; a stream may run longer. */
	timeoutMs: number;
}

export function codeForStatus(status: number): ProviderErrorCode {
	if (status === 401 || status === 403) return 'auth';
	if (status === 429) return 'rate_limited';
	if (status === 408 || status === 504) return 'timeout';
	if (status === 400 || status === 404 || status === 413 || status === 422) return 'bad_request';
	if (status >= 500) return 'server_error';
	return `http_${status}`;
}

/**
 * POSTs JSON. Throws a ProviderError that holds the status and never the body, because a
 * provider may repeat part of the key in it.
 */
export async function postJson(
	options: HttpOptions,
	url: string,
	headers: Record<string, string>,
	body: unknown,
	signal?: AbortSignal
): Promise<Response> {
	const timeout = AbortSignal.timeout(options.timeoutMs);
	const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
	let response: Response;
	try {
		response = await options.fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...headers },
			body: JSON.stringify(body),
			signal: combined
		});
	} catch {
		if (signal?.aborted) throw new ProviderError('aborted');
		throw new ProviderError(timeout.aborted ? 'timeout' : 'network');
	}
	if (!response.ok) {
		await response.body?.cancel().catch(() => {});
		throw new ProviderError(codeForStatus(response.status), response.status);
	}
	return response;
}

/**
 * Any request with the same error handling as `postJson`: a GET for the state of a batch, a
 * multipart upload of a batch file. The body of a failure is never read.
 */
export async function send(
	options: HttpOptions,
	url: string,
	init: { method: string; headers: Record<string, string>; body?: RequestInit['body'] },
	signal?: AbortSignal
): Promise<Response> {
	const timeout = AbortSignal.timeout(options.timeoutMs);
	const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
	let response: Response;
	try {
		response = await options.fetch(url, { ...init, signal: combined });
	} catch {
		if (signal?.aborted) throw new ProviderError('aborted');
		throw new ProviderError(timeout.aborted ? 'timeout' : 'network');
	}
	if (!response.ok) {
		await response.body?.cancel().catch(() => {});
		throw new ProviderError(codeForStatus(response.status), response.status);
	}
	return response;
}

/** The lines of a JSONL body that parse; a line that does not is skipped. */
export async function readJsonLines(response: Response): Promise<unknown[]> {
	let text: string;
	try {
		text = await response.text();
	} catch {
		throw new ProviderError('malformed_response', response.status);
	}
	const out: unknown[] = [];
	for (const line of text.split('\n')) {
		if (line.trim() === '') continue;
		try {
			out.push(JSON.parse(line));
		} catch {
			// A broken line is a result that is missing; its request fails as such.
		}
	}
	return out;
}

export async function readJson(response: Response): Promise<unknown> {
	try {
		return await response.json();
	} catch {
		throw new ProviderError('malformed_response', response.status);
	}
}

export function asRecord(value: unknown): Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: {};
}

export function asNumber(value: unknown): number {
	return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/** Splits a base URL and a path without doubling or losing the slash. */
export function joinUrl(base: string, path: string): string {
	return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}
