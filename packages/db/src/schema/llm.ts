import { sql } from 'drizzle-orm';
import {
	bigint,
	boolean,
	check,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	unique,
	uuid
} from 'drizzle-orm/pg-core';
import { createdAt, hasSchemaVersion, id, isOneOf, updatedAt, type Versioned } from './columns';
import { user } from './user';

export const providerKinds = ['mistral', 'anthropic', 'openai_compatible'] as const;
export type ProviderKind = (typeof providerKinds)[number];

/** The roles of docs/04: code asks for a role, the admin maps it to a model. */
export const modelRoles = [
	'author',
	'validator',
	'tutor',
	'explainer',
	'grader',
	'vision',
	'formaliser',
	'embed'
] as const;
export type ModelRole = (typeof modelRoles)[number];

export const budgetScopes = ['instance', 'course', 'user'] as const;
export type BudgetScope = (typeof budgetScopes)[number];

export const llmCallStatuses = ['ok', 'error', 'invalid_output', 'budget_reached'] as const;
export type LlmCallStatus = (typeof llmCallStatuses)[number];

/**
 * A model provider the admin configured. The key is stored encrypted with the master
 * key whose number is `key_version`; it never leaves the server.
 */
export const provider = pgTable(
	'provider',
	{
		id: id(),
		kind: text('kind').$type<ProviderKind>().notNull(),
		label: text('label').notNull().unique(),
		/** Empty for the hosted default of the kind; required for `openai_compatible`. */
		baseUrl: text('base_url'),
		apiKeyCiphertext: text('api_key_ciphertext').notNull(),
		keyVersion: integer('key_version').notNull(),
		enabled: boolean('enabled').notNull().default(true),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		check('provider_kind', isOneOf(table.kind, providerKinds)),
		check('provider_key_version_positive', sql`${table.keyVersion} >= 1`),
		check(
			'provider_base_url_for_compatible',
			sql`${table.kind} <> 'openai_compatible' or ${table.baseUrl} is not null`
		)
	]
);

/** One row per role. A provider that a slot uses cannot be deleted. */
export const modelSlot = pgTable(
	'model_slot',
	{
		role: text('role').$type<ModelRole>().primaryKey(),
		providerId: uuid('provider_id')
			.notNull()
			.references(() => provider.id, { onDelete: 'restrict' }),
		model: text('model').notNull(),
		params: jsonb('params').$type<Versioned>().notNull().default({ schema_version: 1 }),
		updatedAt: updatedAt()
	},
	(table) => [
		check('model_slot_role', isOneOf(table.role, modelRoles)),
		check('model_slot_params_schema_version', hasSchemaVersion(table.params))
	]
);

/**
 * A spending limit per calendar month (UTC). `scope_id` is the course or the person,
 * and empty for the instance.
 */
export const budget = pgTable(
	'budget',
	{
		id: id(),
		scope: text('scope').$type<BudgetScope>().notNull(),
		scopeId: uuid('scope_id'),
		limitMicroUsd: bigint('limit_micro_usd', { mode: 'number' }).notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		unique('budget_scope_unique').on(table.scope, table.scopeId).nullsNotDistinct(),
		check('budget_scope', isOneOf(table.scope, budgetScopes)),
		check('budget_limit_not_negative', sql`${table.limitMicroUsd} >= 0`),
		check(
			'budget_scope_id_matches_scope',
			sql`(${table.scope} = 'instance') = (${table.scopeId} is null)`
		)
	]
);

/**
 * The call log. One row per gateway call, repair rounds included. Prompt and response
 * bodies are not stored, and no secret reaches a row. `course_id` and `job_run_id`
 * carry no foreign key: those tables belong to later milestones.
 */
export const llmCall = pgTable(
	'llm_call',
	{
		id: id(),
		createdAt: createdAt(),
		role: text('role').$type<ModelRole>().notNull(),
		providerId: uuid('provider_id').references(() => provider.id, { onDelete: 'set null' }),
		model: text('model').notNull(),
		promptId: text('prompt_id').notNull(),
		promptVersion: integer('prompt_version').notNull(),
		inputTokens: integer('input_tokens').notNull().default(0),
		outputTokens: integer('output_tokens').notNull().default(0),
		costMicroUsd: bigint('cost_micro_usd', { mode: 'number' }).notNull().default(0),
		latencyMs: integer('latency_ms').notNull().default(0),
		repairRounds: integer('repair_rounds').notNull().default(0),
		status: text('status').$type<LlmCallStatus>().notNull(),
		errorCode: text('error_code'),
		userId: uuid('user_id').references(() => user.id, { onDelete: 'set null' }),
		courseId: uuid('course_id'),
		jobRunId: uuid('job_run_id'),
		entityKind: text('entity_kind'),
		entityId: text('entity_id')
	},
	(table) => [
		index('llm_call_created_at_idx').on(table.createdAt),
		index('llm_call_user_created_at_idx').on(table.userId, table.createdAt),
		index('llm_call_course_created_at_idx').on(table.courseId, table.createdAt),
		check('llm_call_role', isOneOf(table.role, modelRoles)),
		check('llm_call_status', isOneOf(table.status, llmCallStatuses))
	]
);
