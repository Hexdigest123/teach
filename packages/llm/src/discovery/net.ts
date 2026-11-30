import { lookup } from 'node:dns/promises';
import type { FetchLike } from '../adapters/http';

/** Whether a host is on the machine or in a private network. */
export function isPrivateHost(hostname: string): boolean {
	const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
	if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
	if (
		host.endsWith('.internal') ||
		host.endsWith('.lan') ||
		(!host.includes('.') && !host.includes(':'))
	) {
		return true;
	}
	const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
	if (v4) {
		const [a, b] = [Number(v4[1]), Number(v4[2])];
		return (
			a === 10 ||
			a === 127 ||
			a === 0 ||
			(a === 169 && b === 254) ||
			(a === 172 && b >= 16 && b <= 31) ||
			(a === 192 && b === 168) ||
			(a === 100 && b >= 64 && b <= 127)
		);
	}
	if (host.includes(':')) {
		return (
			host === '::1' ||
			host === '::' ||
			host.startsWith('fe80:') ||
			host.startsWith('fc') ||
			host.startsWith('fd') ||
			host.startsWith('::ffff:')
		);
	}
	return false;
}

function isIpLiteral(host: string): boolean {
	const bare = host.replace(/^\[|\]$/g, '');
	return bare.includes(':') || /^\d{1,3}(\.\d{1,3}){3}$/.test(bare);
}

export type DiscoveryErrorCode =
	| 'blocked_url'
	| 'blocked_redirect'
	| 'auth'
	| 'not_found'
	| 'rate_limited'
	| 'server_error'
	| 'timeout'
	| 'network'
	| 'too_large'
	| 'malformed'
	| `http_${number}`;

/** A failed fetch of a model list. It holds a code and never a body, a key or a header. */
export class DiscoveryError extends Error {
	readonly code: DiscoveryErrorCode;
	readonly status: number | undefined;

	constructor(code: DiscoveryErrorCode, status?: number) {
		super(
			status === undefined
				? `Discovery failed: ${code}`
				: `Discovery failed: ${code} (HTTP ${status})`
		);
		this.name = 'DiscoveryError';
		this.code = code;
		this.status = status;
	}
}

export interface SafeFetchOptions {
	fetch?: FetchLike;
	/** All addresses of a name; replaced in tests. */
	resolve?: (hostname: string) => Promise<string[]>;
	timeoutMs?: number;
	maxBytes?: number;
	/** The address was approved by the admin as a private one (a local model server). */
	allowPrivate?: boolean;
	maxRedirects?: number;
}

export const DISCOVERY_TIMEOUT_MS = 15_000;
export const DISCOVERY_MAX_BYTES = 4 * 1024 * 1024;

async function resolveAll(hostname: string): Promise<string[]> {
	const addresses = await lookup(hostname, { all: true });
	return addresses.map((entry) => entry.address);
}

function codeForStatus(status: number): DiscoveryErrorCode {
	if (status === 401 || status === 403) return 'auth';
	if (status === 404) return 'not_found';
	if (status === 429) return 'rate_limited';
	if (status === 408 || status === 504) return 'timeout';
	if (status >= 500) return 'server_error';
	return `http_${status}`;
}

/**
 * Refuses an address the server must not call: not http or https, a login in the address, or a
 * private host (by its name, or by an address that its name resolves to) unless it was
 * approved. A name that resolves privately later is not caught here; the check is on every hop.
 */
export async function assertCallable(
	url: URL,
	options: Pick<SafeFetchOptions, 'allowPrivate' | 'resolve'>,
	code: 'blocked_url' | 'blocked_redirect' = 'blocked_url'
): Promise<void> {
	if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new DiscoveryError(code);
	if (url.username !== '' || url.password !== '') throw new DiscoveryError(code);
	if (options.allowPrivate) return;
	if (isPrivateHost(url.hostname)) throw new DiscoveryError(code);
	if (!isIpLiteral(url.hostname)) {
		let addresses: string[];
		try {
			addresses = await (options.resolve ?? resolveAll)(url.hostname);
		} catch {
			throw new DiscoveryError('network');
		}
		if (addresses.some((address) => isPrivateHost(address))) throw new DiscoveryError(code);
	}
}

async function readLimited(response: Response, maxBytes: number): Promise<string> {
	const declared = Number(response.headers.get('content-length'));
	if (Number.isFinite(declared) && declared > maxBytes) {
		await response.body?.cancel().catch(() => {});
		throw new DiscoveryError('too_large');
	}
	if (!response.body) return '';
	const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > maxBytes) {
			await reader.cancel().catch(() => {});
			throw new DiscoveryError('too_large');
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder().decode(bytes);
}

/**
 * GETs JSON from a server-side address with a timeout, a size limit and no automatic redirect.
 * Every hop is checked like the first address. A request that carries headers (a key) is only
 * redirected within its own origin, so a key never travels to another host.
 */
export async function safeGetJson(
	address: string,
	headers: Record<string, string>,
	options: SafeFetchOptions = {}
): Promise<unknown> {
	const fetcher = options.fetch ?? fetch;
	const maxBytes = options.maxBytes ?? DISCOVERY_MAX_BYTES;
	const maxRedirects = options.maxRedirects ?? 3;
	const signal = AbortSignal.timeout(options.timeoutMs ?? DISCOVERY_TIMEOUT_MS);
	const credentials = Object.keys(headers).some((name) => name.toLowerCase() !== 'accept');

	let url: URL;
	try {
		url = new URL(address);
	} catch {
		throw new DiscoveryError('blocked_url');
	}
	const origin = url.origin;
	await assertCallable(url, options);

	for (let hop = 0; ; hop += 1) {
		let response: Response;
		try {
			response = await fetcher(url.href, { method: 'GET', headers, redirect: 'manual', signal });
		} catch {
			throw new DiscoveryError(signal.aborted ? 'timeout' : 'network');
		}
		if (response.status >= 300 && response.status < 400) {
			await response.body?.cancel().catch(() => {});
			const location = response.headers.get('location');
			if (!location || hop >= maxRedirects) throw new DiscoveryError('blocked_redirect');
			let next: URL;
			try {
				next = new URL(location, url);
			} catch {
				throw new DiscoveryError('blocked_redirect');
			}
			if (credentials && next.origin !== origin) throw new DiscoveryError('blocked_redirect');
			await assertCallable(
				next,
				// A redirect leaves the private allowance behind unless it stays on the same origin.
				{ allowPrivate: options.allowPrivate && next.origin === origin, resolve: options.resolve },
				'blocked_redirect'
			);
			url = next;
			continue;
		}
		if (!response.ok) {
			await response.body?.cancel().catch(() => {});
			throw new DiscoveryError(codeForStatus(response.status), response.status);
		}
		const body = await readLimited(response, maxBytes).catch((error: unknown) => {
			if (error instanceof DiscoveryError) throw error;
			throw new DiscoveryError(signal.aborted ? 'timeout' : 'network');
		});
		try {
			return JSON.parse(body);
		} catch {
			throw new DiscoveryError('malformed', response.status);
		}
	}
}
