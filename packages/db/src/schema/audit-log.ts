import { check, jsonb, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, hasSchemaVersion, id, type Versioned } from './columns';

/**
 * Append-only record of security-relevant actions. `actor_id` is empty for
 * actions of the system itself. It gains its reference to `user` in the
 * migration that creates that table.
 */
export const auditLog = pgTable(
	'audit_log',
	{
		id: id(),
		actorId: uuid('actor_id'),
		action: text('action').notNull(),
		entityType: text('entity_type'),
		entityId: text('entity_id'),
		detail: jsonb('detail').$type<Versioned>().notNull(),
		ipHash: text('ip_hash'),
		createdAt: createdAt()
	},
	(table) => [check('audit_log_detail_schema_version', hasSchemaVersion(table.detail))]
);
