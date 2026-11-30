import { and, asc, desc, eq, gte, lt, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { llmCall, provider, user, type ModelRole } from '../schema';

export interface UsageDayRow {
	/** The day in UTC, `YYYY-MM-DD`. */
	day: string;
	role: ModelRole;
	providerId: string | null;
	providerLabel: string | null;
	model: string;
	calls: number;
	failedCalls: number;
	inputTokens: number;
	outputTokens: number;
	costMicroUsd: number;
}

/**
 * Calls, tokens and cost per day, role, provider and model, for the days from `from`
 * (inclusive) to `to` (exclusive), newest day first. The usage screen of the admin sums them.
 */
export async function usageByDay(
	db: Executor,
	range: { from: Date; to: Date }
): Promise<UsageDayRow[]> {
	const day = sql<string>`to_char(${llmCall.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`;
	const rows = await db
		.select({
			day,
			role: llmCall.role,
			providerId: llmCall.providerId,
			providerLabel: provider.label,
			model: llmCall.model,
			calls: sql<string>`count(*)`,
			failedCalls: sql<string>`count(*) filter (where ${llmCall.status} <> 'ok')`,
			inputTokens: sql<string>`coalesce(sum(${llmCall.inputTokens}), 0)`,
			outputTokens: sql<string>`coalesce(sum(${llmCall.outputTokens}), 0)`,
			costMicroUsd: sql<string>`coalesce(sum(${llmCall.costMicroUsd}), 0)`
		})
		.from(llmCall)
		.leftJoin(provider, eq(provider.id, llmCall.providerId))
		.where(and(gte(llmCall.createdAt, range.from), lt(llmCall.createdAt, range.to)))
		.groupBy(day, llmCall.role, llmCall.providerId, provider.label, llmCall.model)
		.orderBy(desc(day), asc(llmCall.role), asc(llmCall.model));
	return rows.map((row) => ({
		...row,
		calls: Number(row.calls),
		failedCalls: Number(row.failedCalls),
		inputTokens: Number(row.inputTokens),
		outputTokens: Number(row.outputTokens),
		costMicroUsd: Number(row.costMicroUsd)
	}));
}

export interface BudgetRefusal {
	id: string;
	at: Date;
	role: ModelRole;
	/** `budget_instance`, `budget_course` or `budget_user`: the scope whose limit stopped the call. */
	errorCode: string | null;
	userId: string | null;
	userLabel: string | null;
	courseId: string | null;
	entityKind: string | null;
}

/** The calls a budget stopped, newest first. The row has no limit or spending: those are read from the standing. */
export async function listBudgetRefusals(db: Executor, limit = 20): Promise<BudgetRefusal[]> {
	const rows = await db
		.select({
			id: llmCall.id,
			at: llmCall.createdAt,
			role: llmCall.role,
			errorCode: llmCall.errorCode,
			userId: llmCall.userId,
			userName: user.name,
			userEmail: user.email,
			courseId: llmCall.courseId,
			entityKind: llmCall.entityKind
		})
		.from(llmCall)
		.leftJoin(user, eq(user.id, llmCall.userId))
		.where(eq(llmCall.status, 'budget_reached'))
		.orderBy(desc(llmCall.createdAt), desc(llmCall.id))
		.limit(Math.min(limit, 100));
	return rows.map(({ userName, userEmail, ...row }) => ({
		...row,
		userLabel: userEmail === null ? null : userName === '' ? userEmail : userName
	}));
}

/** Spending of the month so far for every scope that has calls: the instance, each course and each person. */
export async function spendingByScope(
	db: Executor,
	range: { from: Date; to: Date }
): Promise<{ scope: 'course' | 'user'; scopeId: string; costMicroUsd: number }[]> {
	const window = and(gte(llmCall.createdAt, range.from), lt(llmCall.createdAt, range.to));
	const [users, courses] = await Promise.all([
		db
			.select({
				scopeId: llmCall.userId,
				cost: sql<string>`coalesce(sum(${llmCall.costMicroUsd}), 0)`
			})
			.from(llmCall)
			.where(window)
			.groupBy(llmCall.userId),
		db
			.select({
				scopeId: llmCall.courseId,
				cost: sql<string>`coalesce(sum(${llmCall.costMicroUsd}), 0)`
			})
			.from(llmCall)
			.where(window)
			.groupBy(llmCall.courseId)
	]);
	return [
		...users.flatMap((row) =>
			row.scopeId === null
				? []
				: [{ scope: 'user' as const, scopeId: row.scopeId, costMicroUsd: Number(row.cost) }]
		),
		...courses.flatMap((row) =>
			row.scopeId === null
				? []
				: [{ scope: 'course' as const, scopeId: row.scopeId, costMicroUsd: Number(row.cost) }]
		)
	];
}
