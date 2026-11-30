import { detailLines, isTimeZone } from '@teach/core';
import { auditSorts, listAuditActions, queryAuditTable, type AuditSort, type Db } from '@teach/db';
import { finishView, readTableState, type TableSpec } from '../../table-query.ts';
import { requireAdmin, type GuardEvent } from '../auth/guard.ts';
import { displayName } from './invitations.ts';

export interface AuditDeps {
	db: Db;
}

const day = /^\d{4}-\d{2}-\d{2}$/;

/** What the address of the audit table can say. The same names are the columns of the table. */
export const auditTable = {
	sorts: auditSorts,
	defaultSort: { column: 'time', direction: 'desc' },
	defaultPageSize: 25,
	searchLength: 200,
	filters: {
		action: (value: string) => (value === '' ? undefined : value.slice(0, 100)),
		actor: (value: string) => (value === '' ? undefined : value.slice(0, 254)),
		// A date that is not one is dropped, so the form shows what the filter did.
		from: (value: string) => (day.test(value) ? value : undefined),
		to: (value: string) => (day.test(value) ? value : undefined)
	}
} as const satisfies TableSpec<AuditSort, 'action' | 'actor' | 'from' | 'to'>;

/**
 * The audit log for the admin: one page, ordered, searched and filtered as the
 * address says, newest first unless it says otherwise. Read-only. The detail of
 * an entry leaves here only as lines of text that went through `maskDetail`, and
 * the hash of an address not at all. When the log cannot be read the page still
 * comes, with `failed` set and no rows, so that the table can say so and the
 * toolbar can be used to try again.
 */
export async function loadAudit(deps: AuditDeps, event: GuardEvent) {
	const admin = requireAdmin(event);
	const state = readTableState(event.url.searchParams, auditTable);
	const timeZone = isTimeZone(admin.timeZone) ? admin.timeZone : 'UTC';

	let page: Awaited<ReturnType<typeof queryAuditTable>> | null = null;
	let actions: string[] = [];
	try {
		[page, actions] = await Promise.all([
			queryAuditTable(deps.db, {
				search: state.q,
				sort: state.sort,
				direction: state.direction,
				page: state.page,
				pageSize: state.pageSize,
				action: state.filters.action,
				actor: state.filters.actor,
				from: state.filters.from,
				to: state.filters.to,
				timeZone
			}),
			listAuditActions(deps.db)
		]);
	} catch (error) {
		// The kind of error alone: a message could hold what was searched for.
		console.error(
			JSON.stringify({
				level: 'error',
				event: 'audit_table_failed',
				reason: error instanceof Error ? error.name : 'unknown'
			})
		);
	}

	return {
		table: finishView(state, page?.total ?? 0, page?.page ?? 1),
		failed: page === null,
		actions,
		entries: (page?.items ?? []).map((item) => ({
			id: item.id,
			at: item.createdAt.toISOString(),
			action: item.action,
			entityType: item.entityType,
			entityId: item.entityId,
			actor:
				item.actor === null
					? null
					: {
							name: item.actor.name.trim() === '' ? null : displayName(item.actor),
							email: item.actor.email
						},
			detail: detailLines(item.detail)
		})),
		timeZone
	};
}
