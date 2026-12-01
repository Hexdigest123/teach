import {
	ProviderError,
	type BatchApi,
	type BatchItemResult,
	type ModelRequest,
	type ModelResponse,
	type ProviderErrorCode,
	type ProviderKind
} from '../types';
import type { RequestRecord, RequestStore } from './requests';

/**
 * Thrown to every call that waits on a batch when the worker stops. The batch goes on at the
 * provider; the job runs again after the restart and finds its requests in the store.
 */
export class BatchWaitInterrupted extends Error {
	constructor() {
		super('The wait for a batch was interrupted by a shutdown');
		this.name = 'BatchWaitInterrupted';
	}
}

export interface BatchTransportOptions {
	store: RequestStore;
	/** How long requests are collected before they go out as one batch. */
	windowMs?: number;
	/** At most this many requests in one batch. */
	maxRequests?: number;
	/** At most about this many bytes of requests in one batch. */
	maxBytes?: number;
	/** The first wait before a batch is polled, and the longest wait between polls. */
	pollMs?: { first: number; max: number };
	/** A failure that is not the caller's (the store, a poll), for the log. Never a key or a body. */
	onError?: (event: string, error: unknown) => void;
}

export interface BatchCall {
	api: BatchApi;
	/** Requests of one group go into one batch: the provider and the model. */
	group: string;
	hash: string;
	provider: ProviderKind;
	promptId: string;
	request: ModelRequest;
	/** What the store had for the hash, when the caller looked it up already. */
	existing?: RequestRecord | undefined;
	signal?: AbortSignal;
}

interface Waiter {
	resolve(response: ModelResponse): void;
	reject(error: unknown): void;
}

interface Queued {
	call: BatchCall;
	bytes: number;
}

interface Group {
	items: Queued[];
	bytes: number;
	timer: ReturnType<typeof setTimeout> | undefined;
}

const DEFAULT_WINDOW_MS = 2_000;
const DEFAULT_MAX_REQUESTS = 2_000;
const DEFAULT_MAX_BYTES = 100_000_000;
const DEFAULT_POLL = { first: 5_000, max: 60_000 };

/** Errors of a poll that waiting may cure; any other ends the batch for its callers. */
const transient = new Set<ProviderErrorCode>([
	'network',
	'timeout',
	'server_error',
	'rate_limited',
	'malformed_response'
]);

/**
 * Sends background requests through the batch endpoints. Calls made close together (within
 * `windowMs`) for one provider and model go out as one batch; each caller waits for the answer
 * of its own request. A request whose identical twin waits already joins it, in this process
 * through memory and across restarts through the store, which also keeps every answer that
 * arrives, so that a job that runs again finds it.
 */
export class BatchTransport {
	readonly #options: BatchTransportOptions;
	readonly #waiters = new Map<string, Waiter[]>();
	readonly #groups = new Map<string, Group>();
	/** The batches that are polled, by id, with the requests of each. */
	readonly #polls = new Map<
		string,
		{ hashes: Set<string>; timer?: ReturnType<typeof setTimeout> }
	>();
	#interrupted = false;

	constructor(options: BatchTransportOptions) {
		this.#options = options;
	}

	/** Resolves with the answer of the request or rejects with a ProviderError. */
	async complete(call: BatchCall): Promise<ModelResponse> {
		if (this.#interrupted) throw new BatchWaitInterrupted();
		const known = this.#waiters.get(call.hash);
		if (known) return this.#wait(call, known);
		const waiters: Waiter[] = [];
		this.#waiters.set(call.hash, waiters);
		const waiting = this.#wait(call, waiters);
		try {
			const record =
				call.existing === undefined ? await this.#options.store.find(call.hash) : call.existing;
			if (record?.status === 'done' && record.response) {
				this.#settle(call.hash, { ok: true, response: record.response });
			} else if (record?.status === 'pending' && record.batchId !== null) {
				this.#poll(call.api, record.batchId, [call.hash]);
			} else {
				this.#enqueue(call);
			}
		} catch (error) {
			this.#settle(call.hash, { ok: false, error });
		}
		return waiting;
	}

	/** Lets every waiting call go with `BatchWaitInterrupted` and stops polling. */
	interrupt(): void {
		this.#interrupted = true;
		for (const group of this.#groups.values()) clearTimeout(group.timer);
		this.#groups.clear();
		for (const poll of this.#polls.values()) clearTimeout(poll.timer);
		this.#polls.clear();
		for (const hash of [...this.#waiters.keys()])
			this.#settle(hash, { ok: false, error: new BatchWaitInterrupted() });
	}

	/** How many requests wait for an answer, for tests and the log. */
	get waiting(): number {
		return this.#waiters.size;
	}

	#wait(call: BatchCall, waiters: Waiter[]): Promise<ModelResponse> {
		return new Promise<ModelResponse>((resolve, reject) => {
			const waiter: Waiter = { resolve, reject };
			waiters.push(waiter);
			const signal = call.signal;
			if (!signal) return;
			const abort = () => {
				const index = waiters.indexOf(waiter);
				if (index >= 0) waiters.splice(index, 1);
				// The request stays in its batch; its answer is stored for the next call.
				reject(new ProviderError('aborted'));
			};
			if (signal.aborted) abort();
			else signal.addEventListener('abort', abort, { once: true });
		});
	}

	#settle(
		hash: string,
		outcome: { ok: true; response: ModelResponse } | { ok: false; error: unknown }
	) {
		const waiters = this.#waiters.get(hash);
		this.#waiters.delete(hash);
		for (const waiter of waiters ?? []) {
			if (outcome.ok) waiter.resolve(outcome.response);
			else waiter.reject(outcome.error);
		}
	}

	#enqueue(call: BatchCall): void {
		const bytes = JSON.stringify(call.request).length;
		let group = this.#groups.get(call.group);
		if (!group) {
			group = { items: [], bytes: 0, timer: undefined };
			this.#groups.set(call.group, group);
		}
		group.items.push({ call, bytes });
		group.bytes += bytes;
		const full =
			group.items.length >= (this.#options.maxRequests ?? DEFAULT_MAX_REQUESTS) ||
			group.bytes >= (this.#options.maxBytes ?? DEFAULT_MAX_BYTES);
		if (full) this.#flush(call.group);
		else
			group.timer ??= setTimeout(
				() => this.#flush(call.group),
				this.#options.windowMs ?? DEFAULT_WINDOW_MS
			);
	}

	#flush(key: string): void {
		const group = this.#groups.get(key);
		if (!group) return;
		clearTimeout(group.timer);
		this.#groups.delete(key);
		void this.#submit(group.items.map((item) => item.call));
	}

	async #submit(calls: BatchCall[]): Promise<void> {
		const first = calls[0];
		if (!first || this.#interrupted) return;
		let batchId: string;
		try {
			batchId = await first.api.submit(
				calls.map((call) => ({ customId: call.hash, request: call.request }))
			);
		} catch (error) {
			for (const call of calls) this.#settle(call.hash, { ok: false, error });
			return;
		}
		try {
			await this.#options.store.record(
				calls.map((call) => ({
					hash: call.hash,
					mode: 'batch',
					status: 'pending',
					batchId,
					response: null,
					errorCode: null,
					provider: call.provider,
					model: call.request.model,
					promptId: call.promptId,
					charged: false
				}))
			);
		} catch (error) {
			// The batch runs anyway; only a restart in the meantime would lose track of it.
			this.#options.onError?.('batch_record_failed', error);
		}
		this.#poll(
			first.api,
			batchId,
			calls.map((call) => call.hash)
		);
	}

	#poll(api: BatchApi, batchId: string, hashes: string[]): void {
		const known = this.#polls.get(batchId);
		if (known) {
			for (const hash of hashes) known.hashes.add(hash);
			return;
		}
		const poll: { hashes: Set<string>; timer?: ReturnType<typeof setTimeout> } = {
			hashes: new Set(hashes)
		};
		this.#polls.set(batchId, poll);
		const { first, max } = this.#options.pollMs ?? DEFAULT_POLL;
		const step = (delay: number) => {
			poll.timer = setTimeout(() => {
				void this.#check(api, batchId, poll.hashes).then((ended) => {
					if (ended) this.#polls.delete(batchId);
					else if (this.#polls.get(batchId) === poll) step(Math.min(max, delay * 1.5));
				});
			}, delay);
		};
		step(first);
	}

	/** One poll. True when the batch is over for its callers. */
	async #check(api: BatchApi, batchId: string, hashes: Set<string>): Promise<boolean> {
		let results: BatchItemResult[];
		try {
			const state = await api.check(batchId);
			if (state.state === 'pending') return false;
			results = state.results;
		} catch (error) {
			if (error instanceof ProviderError && transient.has(error.code)) {
				this.#options.onError?.('batch_poll_failed', error);
				return false;
			}
			// The batch cannot be read (it is gone, or the key no longer works): its callers fail
			// and the job's retry submits again.
			await this.#store('settle', () =>
				this.#options.store.settle(
					batchId,
					[...hashes].map((hash) => ({ hash, errorCode: 'batch_failed' }))
				)
			);
			for (const hash of hashes)
				this.#settle(hash, { ok: false, error: new ProviderError('batch_failed') });
			return true;
		}
		const byHash = new Map(results.map((result) => [result.customId, result]));
		const missing = [...hashes].filter((hash) => !byHash.has(hash));
		await this.#store('settle', () =>
			this.#options.store.settle(batchId, [
				...results.map((result) =>
					result.ok
						? { hash: result.customId, response: result.response }
						: { hash: result.customId, errorCode: result.code }
				),
				...missing.map((hash) => ({ hash, errorCode: 'batch_expired' }))
			])
		);
		for (const result of results) {
			if (result.ok) this.#settle(result.customId, { ok: true, response: result.response });
			else this.#settle(result.customId, { ok: false, error: new ProviderError(result.code) });
		}
		for (const hash of missing)
			this.#settle(hash, { ok: false, error: new ProviderError('batch_expired') });
		return true;
	}

	async #store(event: string, work: () => Promise<void>): Promise<void> {
		try {
			await work();
		} catch (error) {
			this.#options.onError?.(`batch_${event}_failed`, error);
		}
	}
}
