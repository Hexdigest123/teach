import { isTimeZone } from '@teach/core';
import { listAuditActions, listAuditEntries, type Db } from '@teach/db';
import { z } from 'zod';
import { requireAdmin, type GuardEvent } from '../auth/guard.ts';
import { detailLines } from './audit-detail.ts';
import { displayName } from './invitations.ts';

export interface AuditDeps {
	db: Db;
}

const pageSize = 50;
const day = /^\d{4}-\d{2}-\d{2}$/;

function readFilters(params: URLSearchParams) {
	const cursor = params.get('cursor');
	const from = params.get('from') ?? '';
	const to = params.get('to') ?? '';
	return {
		action: (params.get('action') ?? '').trim().slice(0, 100),
		actor: (params.get('actor') ?? '').trim().slice(0, 254),
		// A date that is not one is dropped, so the form shows what the filter did.
		from: day.test(from) ? from : '',
		to: day.test(to) ? to : '',
		cursor: cursor !== null && z.uuid().safeParse(cursor).success ? cursor : undefined
	};
}

/**
 * The audit log for the admin: one page, newest first, with the filters of the
 * address bar. Read-only. The detail of an entry leaves here only as lines of
 * text that went through `maskDetail`, and the hash of an address not at all.
 */
export async function loadAudit(deps: AuditDeps, event: GuardEvent) {
	const admin = requireAdmin(event);
	const { cursor, ...filters } = readFilters(event.url.searchParams);
	const timeZone = isTimeZone(admin.timeZone) ? admin.timeZone : 'UTC';

	const [page, actions] = await Promise.all([
		listAuditEntries(deps.db, {
			action: filters.action,
			actor: filters.actor,
			from: filters.from,
			to: filters.to,
			timeZone,
			cursor,
			limit: pageSize
		}),
		listAuditActions(deps.db)
	]);

	return {
		filters,
		actions,
		entries: page.items.map((item) => ({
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
		hasPrevious: cursor !== undefined,
		nextCursor: page.nextCursor,
		timeZone
	};
}
