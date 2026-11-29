import type { Executor } from '../client';
import { auditLog } from '../schema';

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
