import { and, desc, eq, gte, ilike, like, lt, or, sql, type SQL } from 'drizzle-orm';
import type { Executor } from '../client';
import { auditLog, user, type Versioned } from '../schema';
import { containsPattern, isoDate, isUuid, prefixPattern } from './search';

export interface AuditEntry {
	/** The acting user, or null for an action of the system itself. */
	actorId: string | null;
	action: string;
	entityType?: string;
	entityId?: string;
	/** Never contains secrets, answers or prompt text. */
	detail?: Record<string, unknown>;
	ipHash?: string;
}

const DETAIL_SCHEMA_VERSION = 1;

/** Appends one entry. The audit log has no update and no delete. */
export async function recordAudit(db: Executor, entry: AuditEntry): Promise<void> {
	await db.insert(auditLog).values({
		actorId: entry.actorId,
		action: entry.action,
		entityType: entry.entityType,
		entityId: entry.entityId,
		detail: { ...entry.detail, schema_version: DETAIL_SCHEMA_VERSION },
		ipHash: entry.ipHash
	});
}

export interface AuditFilter {
	/** Only entries of exactly this action. */
	action?: string;
	/** Only entries whose action begins with this text, such as `cli.` or `auth.sign_in`. */
	actionPrefix?: string;
	/** Only entries made at or after this moment. */
	since?: Date;
	/** Only entries whose actor has this text in their address or name, in any case. */
	actor?: string;
	/** The first day, as `YYYY-MM-DD` in `timeZone`. A text that is not a date is ignored. */
	from?: string;
	/** The last day, as `YYYY-MM-DD` in `timeZone`, the whole day included. */
	to?: string;
	/** An IANA time zone; the days above are days there. Defaults to UTC. */
	timeZone?: string;
	/** The `nextCursor` of the page before; the page that follows it. */
	cursor?: string;
	/** Defaults to 50. */
	limit?: number;
}

/** An entry as the admin's table reads it. The hash of the address is not part of it. */
export interface AuditListItem {
	id: string;
	createdAt: Date;
	action: string;
	entityType: string | null;
	entityId: string | null;
	/** As stored. Whoever shows it hides what must not be seen. */
	detail: Versioned;
	/** Null for the system itself, and when the account of the actor is gone. */
	actor: { id: string; name: string; email: string } | null;
}

export interface AuditPage {
	items: AuditListItem[];
	/** Pass as `cursor` for the next page; null on the last page. */
	nextCursor: string | null;
}

const DEFAULT_AUDIT_PAGE_SIZE = 50;

/**
 * One page of the audit log, newest first. The cursor is the id of the last
 * row of the page before: identifiers are time-ordered, so the pages stay the
 * same while entries are added at the top. A cursor that is not an identifier
 * gives the first page. Read-only: nothing here changes an entry.
 */
export async function listAuditEntries(db: Executor, filter: AuditFilter = {}): Promise<AuditPage> {
	const limit = filter.limit ?? DEFAULT_AUDIT_PAGE_SIZE;
	const timeZone = filter.timeZone ?? 'UTC';
	const from = isoDate(filter.from);
	const to = isoDate(filter.to);
	const actor = filter.actor?.trim() ?? '';

	const conditions: (SQL | undefined)[] = [
		filter.action === undefined || filter.action === ''
			? undefined
			: eq(auditLog.action, filter.action),
		filter.actionPrefix === undefined || filter.actionPrefix === ''
			? undefined
			: like(auditLog.action, prefixPattern(filter.actionPrefix)),
		filter.since === undefined ? undefined : gte(auditLog.createdAt, filter.since),
		actor === ''
			? undefined
			: or(ilike(user.email, containsPattern(actor)), ilike(user.name, containsPattern(actor))),
		// A day starts at midnight in the time zone of the reader, not in UTC.
		from === undefined
			? undefined
			: sql`${auditLog.createdAt} >= (${from}::date)::timestamp at time zone ${timeZone}`,
		to === undefined
			? undefined
			: sql`${auditLog.createdAt} < ((${to}::date + 1))::timestamp at time zone ${timeZone}`,
		filter.cursor === undefined || !isUuid(filter.cursor)
			? undefined
			: lt(auditLog.id, filter.cursor)
	];

	const rows = await db
		.select({
			id: auditLog.id,
			createdAt: auditLog.createdAt,
			action: auditLog.action,
			entityType: auditLog.entityType,
			entityId: auditLog.entityId,
			detail: auditLog.detail,
			actor: { id: user.id, name: user.name, email: user.email }
		})
		.from(auditLog)
		.leftJoin(user, eq(user.id, auditLog.actorId))
		.where(and(...conditions))
		.orderBy(desc(auditLog.id))
		.limit(limit + 1);

	const page = rows.slice(0, limit);
	const last = page.at(-1);
	return {
		items: page,
		nextCursor: rows.length > limit && last !== undefined ? last.id : null
	};
}

/** The actions that appear in the log, in alphabetical order, for a filter. */
export async function listAuditActions(db: Executor): Promise<string[]> {
	const rows = await db
		.selectDistinct({ action: auditLog.action })
		.from(auditLog)
		.orderBy(auditLog.action);
	return rows.map((row) => row.action);
}
