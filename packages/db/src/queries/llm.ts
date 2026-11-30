import { and, asc, desc, eq, gte, isNull, lt, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import {
	budget,
	llmCall,
	modelSlot,
	provider,
	type BudgetScope,
	type LlmCallStatus,
	type ModelRole,
	type ProviderKind,
	type Versioned
} from '../schema';
import { violatedConstraint } from './errors';

export type LlmErrorCode =
	'label_taken' | 'provider_not_found' | 'provider_in_use' | 'budget_not_found';

export class LlmQueryError extends Error {
	readonly code: LlmErrorCode;
	constructor(code: LlmErrorCode) {
		super(code);
		this.name = 'LlmQueryError';
		this.code = code;
	}
}

// Providers. The ciphertext is only in `ProviderWithKey`, which the gateway reads. Every
// listing for a screen uses the summary, so a key cannot reach the browser through it.

const summaryColumns = {
	id: provider.id,
	kind: provider.kind,
	label: provider.label,
	baseUrl: provider.baseUrl,
	keyVersion: provider.keyVersion,
	enabled: provider.enabled,
	createdAt: provider.createdAt,
	updatedAt: provider.updatedAt
};

export type ProviderSummary = {
	id: string;
	kind: ProviderKind;
	label: string;
	baseUrl: string | null;
	keyVersion: number;
	enabled: boolean;
	createdAt: Date;
	updatedAt: Date;
};
export type ProviderWithKey = ProviderSummary & { apiKeyCiphertext: string };

export interface NewProvider {
	kind: ProviderKind;
	label: string;
	baseUrl?: string | null;
	apiKeyCiphertext: string;
	keyVersion: number;
	enabled?: boolean;
}

export async function createProvider(db: Executor, row: NewProvider): Promise<ProviderSummary> {
	try {
		const [created] = await db
			.insert(provider)
			.values({ ...row, baseUrl: row.baseUrl ?? null })
			.returning(summaryColumns);
		if (!created) throw new Error('The provider was not created');
		return created;
	} catch (error) {
		if (violatedConstraint(error) === 'provider_label_unique')
			throw new LlmQueryError('label_taken');
		throw error;
	}
}

export async function listProviders(db: Executor): Promise<ProviderSummary[]> {
	return db.select(summaryColumns).from(provider).orderBy(asc(provider.label));
}

export async function findProvider(db: Executor, id: string): Promise<ProviderSummary | undefined> {
	const [row] = await db.select(summaryColumns).from(provider).where(eq(provider.id, id));
	return row;
}

export interface ProviderChanges {
	label?: string;
	baseUrl?: string | null;
	enabled?: boolean;
	/** A new key, already encrypted, with the version of the master key that did it. */
	apiKey?: { ciphertext: string; keyVersion: number };
}

export async function updateProvider(
	db: Executor,
	id: string,
	changes: ProviderChanges
): Promise<ProviderSummary> {
	const values: Partial<typeof provider.$inferInsert> = {};
	if (changes.label !== undefined) values.label = changes.label;
	if (changes.baseUrl !== undefined) values.baseUrl = changes.baseUrl;
	if (changes.enabled !== undefined) values.enabled = changes.enabled;
	if (changes.apiKey) {
		values.apiKeyCiphertext = changes.apiKey.ciphertext;
		values.keyVersion = changes.apiKey.keyVersion;
	}
	try {
		const [row] = await db
			.update(provider)
			.set(values)
			.where(eq(provider.id, id))
			.returning(summaryColumns);
		if (!row) throw new LlmQueryError('provider_not_found');
		return row;
	} catch (error) {
		if (violatedConstraint(error) === 'provider_label_unique')
			throw new LlmQueryError('label_taken');
		throw error;
	}
}

/** Refused (`provider_in_use`) while a model slot uses the provider. */
export async function deleteProvider(db: Executor, id: string): Promise<void> {
	try {
		const deleted = await db
			.delete(provider)
			.where(eq(provider.id, id))
			.returning({ id: provider.id });
		if (deleted.length === 0) throw new LlmQueryError('provider_not_found');
	} catch (error) {
		if (violatedConstraint(error) === 'model_slot_provider_id_provider_id_fk') {
			throw new LlmQueryError('provider_in_use');
		}
		throw error;
	}
}

/** For the gateway and for rotation only. Never pass the result to a screen. */
export async function listProvidersWithKey(db: Executor): Promise<ProviderWithKey[]> {
	return db
		.select({ ...summaryColumns, apiKeyCiphertext: provider.apiKeyCiphertext })
		.from(provider);
}

// Model slots.

export type ModelSlot = {
	role: ModelRole;
	providerId: string;
	model: string;
	params: Versioned;
	updatedAt: Date;
};
export type ModelSlotWithProvider = ModelSlot & { provider: ProviderWithKey };

export async function setModelSlot(
	db: Executor,
	slot: { role: ModelRole; providerId: string; model: string; params?: Versioned }
): Promise<ModelSlot> {
	const params = slot.params ?? { schema_version: 1 };
	try {
		const [row] = await db
			.insert(modelSlot)
			.values({ role: slot.role, providerId: slot.providerId, model: slot.model, params })
			.onConflictDoUpdate({
				target: modelSlot.role,
				set: { providerId: slot.providerId, model: slot.model, params, updatedAt: new Date() }
			})
			.returning();
		if (!row) throw new Error('The slot was not saved');
		return row;
	} catch (error) {
		if (violatedConstraint(error) === 'model_slot_provider_id_provider_id_fk') {
			throw new LlmQueryError('provider_not_found');
		}
		throw error;
	}
}

export async function clearModelSlot(db: Executor, role: ModelRole): Promise<void> {
	await db.delete(modelSlot).where(eq(modelSlot.role, role));
}

export async function listModelSlots(db: Executor): Promise<ModelSlot[]> {
	return db.select().from(modelSlot).orderBy(asc(modelSlot.role));
}

/** The slot with its provider and the encrypted key, for the gateway. */
export async function getModelSlot(
	db: Executor,
	role: ModelRole
): Promise<ModelSlotWithProvider | undefined> {
	const [row] = await db
		.select({
			slot: modelSlot,
			provider: { ...summaryColumns, apiKeyCiphertext: provider.apiKeyCiphertext }
		})
		.from(modelSlot)
		.innerJoin(provider, eq(provider.id, modelSlot.providerId))
		.where(eq(modelSlot.role, role));
	return row ? { ...row.slot, provider: row.provider } : undefined;
}

// Budgets.

export type Budget = {
	id: string;
	scope: BudgetScope;
	scopeId: string | null;
	limitMicroUsd: number;
	updatedAt: Date;
};

const budgetColumns = {
	id: budget.id,
	scope: budget.scope,
	scopeId: budget.scopeId,
	limitMicroUsd: budget.limitMicroUsd,
	updatedAt: budget.updatedAt
};

/** Creates the budget of a scope, or changes its limit. */
export async function setBudget(
	db: Executor,
	scope: BudgetScope,
	scopeId: string | null,
	limitMicroUsd: number
): Promise<Budget> {
	return db.transaction(async (tx) => {
		const same = and(
			eq(budget.scope, scope),
			scopeId === null ? isNull(budget.scopeId) : eq(budget.scopeId, scopeId)
		);
		const [changed] = await tx
			.update(budget)
			.set({ limitMicroUsd })
			.where(same)
			.returning(budgetColumns);
		if (changed) return changed;
		const [created] = await tx
			.insert(budget)
			.values({ scope, scopeId, limitMicroUsd })
			.returning(budgetColumns);
		if (!created) throw new Error('The budget was not saved');
		return created;
	});
}

export async function removeBudget(db: Executor, id: string): Promise<void> {
	const removed = await db.delete(budget).where(eq(budget.id, id)).returning({ id: budget.id });
	if (removed.length === 0) throw new LlmQueryError('budget_not_found');
}

export async function listBudgets(db: Executor): Promise<Budget[]> {
	return db.select(budgetColumns).from(budget).orderBy(asc(budget.scope), asc(budget.scopeId));
}

/** The first instant of the calendar month (UTC) that holds `now`, and of the next one. */
export function monthBounds(now: Date): { start: Date; end: Date } {
	return {
		start: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)),
		end: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
	};
}

export interface SpendScope {
	scope: BudgetScope;
	scopeId: string | null;
}

/** Spending of a scope in the month of `now`, in millionths of a dollar, summed from the call log. */
export async function spentInMonth(db: Executor, scope: SpendScope, now: Date): Promise<number> {
	const { start, end } = monthBounds(now);
	const where = [gte(llmCall.createdAt, start), lt(llmCall.createdAt, end)];
	if (scope.scope === 'user' && scope.scopeId) where.push(eq(llmCall.userId, scope.scopeId));
	if (scope.scope === 'course' && scope.scopeId) where.push(eq(llmCall.courseId, scope.scopeId));
	const [row] = await db
		.select({ total: sql<string>`coalesce(sum(${llmCall.costMicroUsd}), 0)` })
		.from(llmCall)
		.where(and(...where));
	return Number(row?.total ?? 0);
}

export interface BudgetStanding {
	scope: BudgetScope;
	scopeId: string | null;
	limitMicroUsd: number;
	spentMicroUsd: number;
}

/**
 * The budgets that apply to a call of this person for this course, each with what is spent
 * in the month of `now`. A budget is reached when spending equals or exceeds the limit.
 */
export async function budgetStandings(
	db: Executor,
	subject: { userId?: string | null; courseId?: string | null },
	now: Date
): Promise<BudgetStanding[]> {
	const applicable = (await listBudgets(db)).filter(
		(row) =>
			row.scope === 'instance' ||
			(row.scope === 'user' && row.scopeId === (subject.userId ?? undefined)) ||
			(row.scope === 'course' && row.scopeId === (subject.courseId ?? undefined))
	);
	return Promise.all(
		applicable.map(async (row) => ({
			scope: row.scope,
			scopeId: row.scopeId,
			limitMicroUsd: row.limitMicroUsd,
			spentMicroUsd: await spentInMonth(db, row, now)
		}))
	);
}

// The call log.

export interface NewLlmCall {
	role: ModelRole;
	providerId: string | null;
	model: string;
	promptId: string;
	promptVersion: number;
	inputTokens: number;
	outputTokens: number;
	costMicroUsd: number;
	latencyMs: number;
	repairRounds: number;
	status: LlmCallStatus;
	errorCode?: string | null;
	userId?: string | null;
	courseId?: string | null;
	jobRunId?: string | null;
	entityKind?: string | null;
	entityId?: string | null;
	createdAt?: Date;
}

export async function insertLlmCall(db: Executor, row: NewLlmCall): Promise<string> {
	const [created] = await db.insert(llmCall).values(row).returning({ id: llmCall.id });
	if (!created) throw new Error('The call was not logged');
	return created.id;
}

export type LlmCallRow = typeof llmCall.$inferSelect;

export async function listLlmCalls(
	db: Executor,
	filter: { limit?: number; role?: ModelRole; status?: LlmCallStatus } = {}
): Promise<LlmCallRow[]> {
	const where = [];
	if (filter.role) where.push(eq(llmCall.role, filter.role));
	if (filter.status) where.push(eq(llmCall.status, filter.status));
	return db
		.select()
		.from(llmCall)
		.where(and(...where))
		.orderBy(desc(llmCall.createdAt), desc(llmCall.id))
		.limit(Math.min(filter.limit ?? 50, 200));
}

export interface UsageRow {
	role: ModelRole;
	model: string;
	calls: number;
	inputTokens: number;
	outputTokens: number;
	costMicroUsd: number;
}

/** Usage of the month of `now` per role and model, for the admin's usage view. */
export async function usageInMonth(db: Executor, now: Date): Promise<UsageRow[]> {
	const { start, end } = monthBounds(now);
	const rows = await db
		.select({
			role: llmCall.role,
			model: llmCall.model,
			calls: sql<string>`count(*)`,
			inputTokens: sql<string>`coalesce(sum(${llmCall.inputTokens}), 0)`,
			outputTokens: sql<string>`coalesce(sum(${llmCall.outputTokens}), 0)`,
			costMicroUsd: sql<string>`coalesce(sum(${llmCall.costMicroUsd}), 0)`
		})
		.from(llmCall)
		.where(and(gte(llmCall.createdAt, start), lt(llmCall.createdAt, end)))
		.groupBy(llmCall.role, llmCall.model)
		.orderBy(asc(llmCall.role), asc(llmCall.model));
	return rows.map((row) => ({
		...row,
		calls: Number(row.calls),
		inputTokens: Number(row.inputTokens),
		outputTokens: Number(row.outputTokens),
		costMicroUsd: Number(row.costMicroUsd)
	}));
}
