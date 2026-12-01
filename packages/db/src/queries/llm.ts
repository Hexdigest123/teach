import { and, asc, desc, eq, gte, isNull, lt, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import {
	budget,
	llmCall,
	modelSlot,
	type BudgetScope,
	type LlmCallStatus,
	type ModelRole,
	type ProviderKind,
	type Versioned
} from '../schema';

export type LlmErrorCode = 'budget_not_found';

export class LlmQueryError extends Error {
	readonly code: LlmErrorCode;
	constructor(code: LlmErrorCode) {
		super(code);
		this.name = 'LlmQueryError';
		this.code = code;
	}
}

// Model slots.

export type ModelSlot = {
	role: ModelRole;
	provider: ProviderKind;
	model: string;
	params: Versioned;
	updatedAt: Date;
};

export async function setModelSlot(
	db: Executor,
	slot: { role: ModelRole; provider: ProviderKind; model: string; params?: Versioned }
): Promise<ModelSlot> {
	const params = slot.params ?? { schema_version: 1 };
	const [row] = await db
		.insert(modelSlot)
		.values({ role: slot.role, provider: slot.provider, model: slot.model, params })
		.onConflictDoUpdate({
			target: modelSlot.role,
			set: { provider: slot.provider, model: slot.model, params, updatedAt: new Date() }
		})
		.returning();
	if (!row) throw new Error('The slot was not saved');
	return row;
}

export async function clearModelSlot(db: Executor, role: ModelRole): Promise<void> {
	await db.delete(modelSlot).where(eq(modelSlot.role, role));
}

export async function listModelSlots(db: Executor): Promise<ModelSlot[]> {
	return db.select().from(modelSlot).orderBy(asc(modelSlot.role));
}

/** The stored slot of a role; undefined when the admin left it at the built-in default. */
export async function getModelSlot(db: Executor, role: ModelRole): Promise<ModelSlot | undefined> {
	const [row] = await db.select().from(modelSlot).where(eq(modelSlot.role, role));
	return row;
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
	provider: ProviderKind | null;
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
	/** True when a request of the call went through a batch endpoint. */
	batch?: boolean;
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
