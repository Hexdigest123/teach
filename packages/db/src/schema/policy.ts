import { sql } from 'drizzle-orm';
import { check, integer, jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import { createdAt, hasSchemaVersion, type Versioned } from './columns';

/**
 * The versioned set of thresholds for gates, mastery and scheduling. Rows are
 * immutable: a change is a new version. Other tables refer to `version`, so it
 * is the primary key.
 */
export const policy = pgTable(
	'policy',
	{
		version: integer('version').primaryKey(),
		params: jsonb('params').$type<Versioned>().notNull(),
		note: text('note'),
		createdAt: createdAt()
	},
	(table) => [
		check('policy_version_positive', sql`${table.version} >= 1`),
		check('policy_params_schema_version', hasSchemaVersion(table.params))
	]
);
