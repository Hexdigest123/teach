import {
	modelRoles,
	monthBounds,
	usageByDay,
	usageByScope,
	type ScopeUsageRow,
	type UsageDayRow
} from '@teach/db';
import { providerLabels } from '@teach/llm';
import { finishView, readTableState, type TableSpec } from '../../table-query.ts';
import { requireAdmin } from '../auth/guard.ts';
import { clock, type LlmAdminDeps, type LlmAdminEvent } from './llm-shared.ts';

/** `YYYY-MM` of the address bar, or the month of `now`. A text that is no month is ignored. */
export function monthOf(value: string | null, now: Date): string {
	return value !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
		? value
		: now.toISOString().slice(0, 7);
}

/** The month before `month`, as many times as `count` says, newest first, starting with `month`. */
export function monthsBack(month: string, count: number): string[] {
	const [year, number] = month.split('-').map(Number) as [number, number];
	return Array.from({ length: count }, (_, index) => {
		const date = new Date(Date.UTC(year, number - 1 - index, 1));
		return date.toISOString().slice(0, 7);
	});
}

export const usageSorts = [
	'day',
	'role',
	'provider',
	'model',
	'calls',
	'inputTokens',
	'outputTokens',
	'costMicroUsd'
] as const;
export type UsageSort = (typeof usageSorts)[number];

/** What the address of the usage table can say: the month and the role come with it. */
export const usageTable = {
	sorts: usageSorts,
	defaultSort: { column: 'day', direction: 'desc' },
	defaultPageSize: 25,
	searchLength: 100,
	filters: {
		// A month that is not the current one stays in the address with the rest of the table.
		month: (value: string) => (/^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : undefined),
		role: (value: string) => modelRoles.find((role) => role === value)
	}
} as const satisfies TableSpec<UsageSort, 'month' | 'role'>;

/** The name of the provider of a logged call; null for a provider that no longer exists. */
const labelOf = (row: UsageDayRow): string | null =>
	row.provider === null ? null : providerLabels[row.provider];

interface Total {
	calls: number;
	failedCalls: number;
	inputTokens: number;
	outputTokens: number;
	costMicroUsd: number;
}

const empty = (): Total => ({
	calls: 0,
	failedCalls: 0,
	inputTokens: 0,
	outputTokens: 0,
	costMicroUsd: 0
});

function add(total: Total, row: Total) {
	total.calls += row.calls;
	total.failedCalls += row.failedCalls;
	total.inputTokens += row.inputTokens;
	total.outputTokens += row.outputTokens;
	total.costMicroUsd += row.costMicroUsd;
}

function sortValue(row: UsageDayRow, sort: UsageSort): string | number {
	switch (sort) {
		case 'provider':
			return (row.provider ?? '').toLowerCase();
		case 'role':
			return row.role;
		case 'model':
			return row.model.toLowerCase();
		case 'day':
			return row.day;
		default:
			return row[sort];
	}
}

/**
 * Calls, tokens and cost of one month: the totals, per slot (role) and per provider, and the
 * rows per day, which are searched, ordered and paged as the address says. The month is small
 * enough to be ordered here; the database only sums.
 */
export async function loadUsage(deps: LlmAdminDeps, event: LlmAdminEvent) {
	requireAdmin(event);
	const now = clock(deps);
	const state = readTableState(event.url.searchParams, usageTable);
	const month = monthOf(state.filters.month === '' ? null : state.filters.month, now);
	const from = new Date(`${month}-01T00:00:00Z`);
	const { end: to } = monthBounds(from);

	let rows: UsageDayRow[] | null = null;
	let people: ScopeUsageRow[] = [];
	let courses: ScopeUsageRow[] = [];
	try {
		[rows, people, courses] = await Promise.all([
			usageByDay(deps.db, { from, to }),
			usageByScope(deps.db, 'user', { from, to }),
			usageByScope(deps.db, 'course', { from, to })
		]);
	} catch (error) {
		console.error(
			JSON.stringify({
				level: 'error',
				event: 'usage_failed',
				reason: error instanceof Error ? error.name : 'unknown'
			})
		);
	}
	const all = rows ?? [];

	const total = empty();
	const byRole = new Map<string, Total>();
	const byProvider = new Map<string, Total & { label: string | null }>();
	for (const row of all) {
		add(total, row);
		const role = byRole.get(row.role) ?? empty();
		add(role, row);
		byRole.set(row.role, role);
		const key = row.provider ?? '';
		const provider = byProvider.get(key) ?? { ...empty(), label: labelOf(row) };
		add(provider, row);
		byProvider.set(key, provider);
	}

	const needle = state.q.toLowerCase();
	const matching = all.filter(
		(row) =>
			(state.filters.role === '' || row.role === state.filters.role) &&
			(needle === '' ||
				row.model.toLowerCase().includes(needle) ||
				(labelOf(row) ?? '').toLowerCase().includes(needle))
	);
	const sign = state.direction === 'asc' ? 1 : -1;
	matching.sort((a, b) => {
		const left = sortValue(a, state.sort);
		const right = sortValue(b, state.sort);
		if (left < right) return -sign;
		if (left > right) return sign;
		return a.day < b.day ? 1 : a.day > b.day ? -1 : a.role < b.role ? -1 : 1;
	});
	const last = Math.max(1, Math.ceil(matching.length / state.pageSize));
	const page = Math.min(state.page, last);
	const shown = matching.slice((page - 1) * state.pageSize, page * state.pageSize);

	return {
		month,
		months: monthsBack(now.toISOString().slice(0, 7), 12),
		failed: rows === null,
		table: finishView(state, matching.length, page),
		total,
		roles: [...byRole].map(([role, sums]) => ({ role, ...sums })),
		providers: [...byProvider].map(([id, sums]) => ({ id: id === '' ? null : id, ...sums })),
		people,
		courses,
		rows: shown.map((row) => ({
			key: `${row.day}|${row.role}|${row.provider ?? ''}|${row.model}`,
			day: row.day,
			role: row.role,
			providerLabel: labelOf(row),
			model: row.model,
			calls: row.calls,
			failedCalls: row.failedCalls,
			inputTokens: row.inputTokens,
			outputTokens: row.outputTokens,
			costMicroUsd: row.costMicroUsd
		}))
	};
}
