import {
	budgetScopes,
	findCourse,
	findUserByEmail,
	findUserById,
	listBudgetRefusals,
	listBudgets,
	LlmQueryError,
	monthBounds,
	removeBudget,
	setBudget,
	spentInMonth,
	type Budget,
	type BudgetScope
} from '@teach/db';
import { z } from 'zod';
import { requireAdmin } from '../auth/guard.ts';
import {
	audit,
	clock,
	refuse,
	stepUpInfo,
	text,
	type LlmAdminDeps,
	type LlmAdminEvent
} from './llm-shared.ts';

const scopeSchema = z.enum(budgetScopes);
const idSchema = z.uuid();
const MICRO = 1_000_000;

/** Dollars as typed (a comma works) to millionths of a dollar; undefined when it is no amount. */
export function parseLimit(value: string): number | undefined {
	const normal = value.trim().replace(',', '.');
	if (!/^\d{1,9}(\.\d{1,6})?$/.test(normal)) return undefined;
	return Math.round(Number(normal) * MICRO);
}

async function nameOf(deps: LlmAdminDeps, budget: Budget): Promise<string | null> {
	if (budget.scopeId === null) return null;
	if (budget.scope === 'user') {
		const found = await findUserById(deps.db, budget.scopeId);
		return found ? (found.name.trim() === '' ? found.email : found.name) : null;
	}
	return (await findCourse(deps.db, budget.scopeId))?.title ?? null;
}

export async function loadBudgets(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	const now = clock(deps);
	const { start, end } = monthBounds(now);
	const budgets = await listBudgets(deps.db);
	const rows = await Promise.all(
		budgets.map(async (budget) => ({
			id: budget.id,
			scope: budget.scope,
			scopeId: budget.scopeId,
			name: await nameOf(deps, budget),
			limitMicroUsd: budget.limitMicroUsd,
			spentMicroUsd: await spentInMonth(deps.db, budget, now)
		}))
	);
	const standing = new Map(rows.map((row) => [`${row.scope}:${row.scopeId ?? ''}`, row]));
	// Why a call was refused: the scope that stopped it, with its limit and spending now.
	const refusals = (await listBudgetRefusals(deps.db, 20)).map((refusal) => {
		const scope = refusal.errorCode?.replace(/^budget_/, '') as BudgetScope | undefined;
		const scopeId =
			scope === 'user' ? refusal.userId : scope === 'course' ? refusal.courseId : null;
		const budget = scope ? standing.get(`${scope}:${scopeId ?? ''}`) : undefined;
		return {
			id: refusal.id,
			at: refusal.at.toISOString(),
			role: refusal.role,
			scope: scope && budgetScopes.includes(scope) ? scope : null,
			who: refusal.userLabel,
			limitMicroUsd: budget?.limitMicroUsd ?? null,
			spentMicroUsd: budget?.spentMicroUsd ?? null
		};
	});
	return {
		stepUp: await stepUpInfo(deps, admin),
		budgets: rows,
		refusals,
		month: { from: start.toISOString(), to: end.toISOString() },
		timeZone: event.locals.user?.timeZone ?? 'UTC'
	};
}

export type BudgetForm = 'set' | 'remove';

/** Creates the limit of a scope for a month, or changes it. Step-up first: this decides what may be spent. */
export async function setBudgetAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	await deps.stepUp.require(event);
	const data = await event.request.formData();
	const scope = scopeSchema.safeParse(text(data, 'scope'));
	const target = text(data, 'target', 254);
	const limit = parseLimit(text(data, 'limit', 24));
	const values = { scope: text(data, 'scope'), target, limit: text(data, 'limit', 24) };
	if (!scope.success || limit === undefined) return refuse('set', 'invalid_form', { values });

	let scopeId: string | null = null;
	if (scope.data === 'user') {
		const found = await findUserByEmail(deps.db, target.toLowerCase());
		if (!found) return refuse('set', 'unknown_target', { values });
		scopeId = found.id;
	} else if (scope.data === 'course') {
		const id = idSchema.safeParse(target);
		const found = id.success ? await findCourse(deps.db, id.data) : undefined;
		if (!found) return refuse('set', 'unknown_target', { values });
		scopeId = found.id;
	}
	const previous = (await listBudgets(deps.db)).find(
		(row) => row.scope === scope.data && row.scopeId === scopeId
	);
	const saved = await setBudget(deps.db, scope.data, scopeId, limit);
	await audit(deps, event, admin, {
		action: 'budget.set',
		entityType: 'budget',
		entityId: saved.id,
		detail: {
			scope: saved.scope,
			scopeId: saved.scopeId,
			limitMicroUsd: saved.limitMicroUsd,
			previousLimitMicroUsd: previous?.limitMicroUsd ?? null
		}
	});
	return { form: 'set', done: true, scope: saved.scope } as const;
}

export async function removeBudgetAction(deps: LlmAdminDeps, event: LlmAdminEvent) {
	const admin = requireAdmin(event);
	await deps.stepUp.require(event);
	const data = await event.request.formData();
	const id = idSchema.safeParse(text(data, 'id'));
	if (!id.success) return refuse('remove', 'invalid_form');
	const previous = (await listBudgets(deps.db)).find((row) => row.id === id.data);
	if (!previous) return refuse('remove', 'not_found');
	try {
		await removeBudget(deps.db, id.data);
	} catch (error) {
		if (error instanceof LlmQueryError && error.code === 'budget_not_found')
			return refuse('remove', 'not_found');
		throw error;
	}
	await audit(deps, event, admin, {
		action: 'budget.remove',
		entityType: 'budget',
		entityId: id.data,
		detail: {
			scope: previous.scope,
			scopeId: previous.scopeId,
			previousLimitMicroUsd: previous.limitMicroUsd
		}
	});
	return { form: 'remove', done: true, scope: previous.scope } as const;
}
