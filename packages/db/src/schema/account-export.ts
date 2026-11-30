import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, isOneOf, timestamptz } from './columns';
import { user } from './user';

export const accountExportStatuses = ['queued', 'building', 'ready', 'failed'] as const;
export type AccountExportStatus = (typeof accountExportStatuses)[number];

/**
 * One request of a person to download their data. The worker builds the archive and writes it to
 * `storage_key` (`exports/{user_id}/{id}.zip`); the person fetches it through an authenticated
 * route until `expires_at`. The row and the file go with the account.
 */
export const accountExport = pgTable(
	'account_export',
	{
		id: id(),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		status: text('status').$type<AccountExportStatus>().notNull().default('queued'),
		storageKey: text('storage_key'),
		bytes: bigint('bytes', { mode: 'number' }),
		/** A reason word when the build failed; never a message. */
		failure: text('failure'),
		createdAt: createdAt(),
		readyAt: timestamptz('ready_at'),
		expiresAt: timestamptz('expires_at')
	},
	(table) => [
		index('account_export_user_idx').on(table.userId, table.createdAt),
		check('account_export_status', isOneOf(table.status, accountExportStatuses)),
		check(
			'account_export_ready_has_file',
			sql`${table.status} <> 'ready' or (${table.storageKey} is not null and ${table.bytes} is not null and ${table.expiresAt} is not null)`
		)
	]
);
