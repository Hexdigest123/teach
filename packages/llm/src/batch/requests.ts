import { createHash } from 'node:crypto';
import type { ModelRequest, ModelResponse, ProviderKind } from '../types';

/** How a background call is delivered: through the provider's batch endpoint, or live. */
export type BackgroundMode = 'batch' | 'live';

export type RequestStatus = 'pending' | 'done' | 'failed';

/** A request of a background call as it is stored, keyed by the hash of the whole request. */
export interface RequestRecord {
	hash: string;
	mode: BackgroundMode;
	status: RequestStatus;
	/** The provider's id of the batch the request is in; empty for a live call. */
	batchId: string | null;
	response: ModelResponse | null;
	errorCode: string | null;
}

export interface NewRequestRecord extends RequestRecord {
	provider: ProviderKind;
	model: string;
	promptId: string;
	/** A live answer is paid by the call that got it, and is charged at once. */
	charged: boolean;
}

export interface RequestOutcome {
	hash: string;
	response?: ModelResponse;
	errorCode?: string;
}

/**
 * The durable memory of background requests (the `llm_request` table). A call whose identical
 * request has an answer gets it at once; one whose request waits in a batch waits for that
 * batch instead of submitting again. That makes a job that is retried, or that runs again
 * after the worker restarted, cost nothing for the calls it made before.
 */
export interface RequestStore {
	find(hash: string): Promise<RequestRecord | undefined>;
	/** Writes the rows, replacing what was stored under the same hash. */
	record(rows: NewRequestRecord[]): Promise<void>;
	/** The answers and failures of a batch, for the rows that still belong to it. */
	settle(batchId: string, outcomes: RequestOutcome[]): Promise<void>;
	/**
	 * Marks the answer as paid. True for the one call that does so: the call that logs the cost
	 * of the answer; every later call that reuses it logs nothing for it.
	 */
	charge(hash: string): Promise<boolean>;
}

/** JSON with the keys of every object sorted, so that equal requests give equal text. */
export function stableJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
	if (value !== null && typeof value === 'object') {
		const entries = Object.entries(value as Record<string, unknown>)
			.filter(([, inner]) => inner !== undefined)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
		return `{${entries.map(([key, inner]) => `${JSON.stringify(key)}:${stableJson(inner)}`).join(',')}}`;
	}
	return JSON.stringify(value) ?? 'null';
}

/**
 * The key of a request: the provider, the model, the messages, the schema and every parameter.
 * It is 64 hex characters, which is also a valid custom id for both batch APIs.
 */
export function requestHash(provider: ProviderKind, request: ModelRequest): string {
	return createHash('sha256').update(stableJson({ provider, request })).digest('hex');
}
