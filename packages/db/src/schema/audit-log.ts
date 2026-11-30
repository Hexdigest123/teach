import { check, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, hasSchemaVersion, id, type Versioned } from './columns';
import { user } from './user';

/**
 * Append-only record of security-relevant actions. `actor_id` is empty for
 * actions of the system itself, and when the account of the actor was deleted,
 * which anonymises the entry. Triggers (migration 0002) refuse every other
 * update, every delete outside a transaction that has set `teach.audit_retention`
 * to `on`, and every truncate.
 */
export const auditLog = pgTable(
	'audit_log',
	{
		id: id(),
		actorId: uuid('actor_id').references(() => user.id, { onDelete: 'set null' }),
		action: text('action').notNull(),
		entityType: text('entity_type'),
		entityId: text('entity_id'),
		detail: jsonb('detail').$type<Versioned>().notNull(),
		ipHash: text('ip_hash'),
		createdAt: createdAt()
	},
	(table) => [check('audit_log_detail_schema_version', hasSchemaVersion(table.detail))]
);
