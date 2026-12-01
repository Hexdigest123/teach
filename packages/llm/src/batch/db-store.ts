import {
	chargeLlmRequest,
	findLlmRequest,
	recordLlmRequests,
	settleLlmRequests,
	type Executor,
	type StoredModelResponse
} from '@teach/db';
import type { ModelResponse } from '../types';
import type { RequestStore } from './requests';

function toStored(response: ModelResponse): StoredModelResponse {
	return {
		schema_version: 1,
		text: response.text,
		inputTokens: response.usage.inputTokens,
		outputTokens: response.usage.outputTokens,
		finishReason: response.finishReason
	};
}

function fromStored(stored: StoredModelResponse | null): ModelResponse | null {
	if (stored === null) return null;
	return {
		text: stored.text,
		usage: { inputTokens: stored.inputTokens, outputTokens: stored.outputTokens },
		finishReason: stored.finishReason
	};
}

/** The request store over the `llm_request` table. */
export function createDbRequestStore(db: Executor): RequestStore {
	return {
		async find(hash) {
			const row = await findLlmRequest(db, hash);
			return row && { ...row, response: fromStored(row.response) };
		},
		record: (rows) =>
			recordLlmRequests(
				db,
				rows.map((row) => ({ ...row, response: row.response && toStored(row.response) }))
			),
		settle: (batchId, outcomes) =>
			settleLlmRequests(
				db,
				batchId,
				outcomes.map((outcome) => ({
					hash: outcome.hash,
					...(outcome.response ? { response: toStored(outcome.response) } : {}),
					...(outcome.errorCode ? { errorCode: outcome.errorCode } : {})
				}))
			),
		charge: (hash) => chargeLlmRequest(db, hash)
	};
}
