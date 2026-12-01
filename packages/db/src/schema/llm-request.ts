import { check, index, jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import {
	createdAt,
	hasSchemaVersionOrNull,
	isOneOf,
	timestamptz,
	updatedAt,
	type Versioned
} from './columns';

export const llmRequestModes = ['batch', 'live'] as const;
export type LlmRequestMode = (typeof llmRequestModes)[number];

export const llmRequestStatuses = ['pending', 'done', 'failed'] as const;
export type LlmRequestStatus = (typeof llmRequestStatuses)[number];

/** The answer of a stored request: the text, what it used and why it stopped. */
export interface StoredModelResponse extends Versioned {
	schema_version: 1;
	text: string;
	inputTokens: number;
	outputTokens: number;
	finishReason: 'stop' | 'length' | 'other';
}

/**
 * The requests of background model calls (ingestion, the task factory), keyed by the hash of
 * the whole request: provider, model, messages, schema and parameters. A request that has an
 * answer is not asked again; one that waits in a provider's batch is waited for, not sent again,
 * also by a job that runs again after the worker restarted. Rows hold course material and
 * model answers, never a key, and are removed after some days by the daily retention job.
 */
export const llmRequest = pgTable(
	'llm_request',
	{
		hash: text('hash').primaryKey(),
		provider: text('provider').notNull(),
		model: text('model').notNull(),
		promptId: text('prompt_id').notNull(),
		mode: text('mode').$type<LlmRequestMode>().notNull(),
		status: text('status').$type<LlmRequestStatus>().notNull(),
		/** The provider's id of the batch the request was sent in; empty for a live request. */
		batchId: text('batch_id'),
		response: jsonb('response').$type<StoredModelResponse>(),
		errorCode: text('error_code'),
		/** When a call logged the cost of the answer; a later call that reuses it logs none. */
		chargedAt: timestamptz('charged_at'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		index('llm_request_batch_idx').on(table.batchId),
		index('llm_request_updated_at_idx').on(table.updatedAt),
		check('llm_request_mode', isOneOf(table.mode, llmRequestModes)),
		check('llm_request_status', isOneOf(table.status, llmRequestStatuses)),
		check('llm_request_response_schema_version', hasSchemaVersionOrNull(table.response))
	]
);

/**
 * A lock that lives in a row and runs out by itself: the holder renews it while it works, and
 * a holder that died leaves it to the next one once `expires_at` has passed. It replaces locks
 * that would keep a transaction open for as long as the work waits, such as a skill-graph draft
 * that waits hours for a batch.
 */
export const lease = pgTable('lease', {
	name: text('name').primaryKey(),
	holder: text('holder').notNull(),
	expiresAt: timestamptz('expires_at').notNull(),
	createdAt: createdAt()
});
