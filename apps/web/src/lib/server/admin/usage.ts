import { monthBounds, usageByDay } from '@teach/db';
import { requireAdmin } from '../auth/guard.ts';
import { clock, type LlmAdminDeps, type LlmAdminEvent } from './llm-shared.ts';

/** `YYYY-MM` of the address bar, or the month of `now`. A text that is no month is ignored. */
export function monthOf(value: string | null, now: Date): string {
	return value !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(value)
		? value
		: now.toISOString().slice(0, 7);
}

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

/** Tokens and cost of a month, per day, per role and per provider. */
export async function loadUsage(deps: LlmAdminDeps, event: LlmAdminEvent) {
	requireAdmin(event);
	const now = clock(deps);
	const month = monthOf(event.url.searchParams.get('month'), now);
	const from = new Date(`${month}-01T00:00:00Z`);
	const { end: to } = monthBounds(from);
	const rows = await usageByDay(deps.db, { from, to });

	const total = empty();
	const byRole = new Map<string, Total>();
	const byProvider = new Map<string, Total & { label: string | null }>();
	const byDay = new Map<string, Total>();
	for (const row of rows) {
		add(total, row);
		const role = byRole.get(row.role) ?? empty();
		add(role, row);
		byRole.set(row.role, role);
		const key = row.providerId ?? '';
		const provider = byProvider.get(key) ?? { ...empty(), label: row.providerLabel };
		add(provider, row);
		byProvider.set(key, provider);
		const day = byDay.get(row.day) ?? empty();
		add(day, row);
		byDay.set(row.day, day);
	}
	return {
		month,
		total,
		roles: [...byRole].map(([role, sums]) => ({ role, ...sums })),
		providers: [...byProvider].map(([id, sums]) => ({ id: id === '' ? null : id, ...sums })),
		days: [...byDay].map(([day, sums]) => ({ day, ...sums })),
		rows: rows.map((row) => ({
			key: `${row.day}|${row.role}|${row.providerId ?? ''}|${row.model}`,
			day: row.day,
			role: row.role,
			providerLabel: row.providerLabel,
			model: row.model,
			calls: row.calls,
			failedCalls: row.failedCalls,
			inputTokens: row.inputTokens,
			outputTokens: row.outputTokens,
			costMicroUsd: row.costMicroUsd
		})),
		timeZone: event.locals.user?.timeZone ?? 'UTC'
	};
}
