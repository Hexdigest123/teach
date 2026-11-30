import { boolean, index, integer, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id, timestamptz, updatedAt } from './columns';
import { user } from './user';

// The tables below belong to Better Auth, which reads and writes them by these
// property names. Table and column names follow the conventions of the data model.

/**
 * Sessions live in Redis through Better Auth's secondary storage, so this table
 * stays empty. It exists because Better Auth requires it.
 */
export const session = pgTable(
	'session',
	{
		id: id(),
		expiresAt: timestamptz('expires_at').notNull(),
		token: text('token').notNull().unique(),
		ipAddress: text('ip_address'),
		userAgent: text('user_agent'),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [index('session_user_id_idx').on(table.userId)]
);

/** Sign-in methods linked to a user. There are no passwords, so the app adds none. */
export const account = pgTable(
	'account',
	{
		id: id(),
		accountId: text('account_id').notNull(),
		providerId: text('provider_id').notNull(),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		accessToken: text('access_token'),
		refreshToken: text('refresh_token'),
		idToken: text('id_token'),
		accessTokenExpiresAt: timestamptz('access_token_expires_at'),
		refreshTokenExpiresAt: timestamptz('refresh_token_expires_at'),
		scope: text('scope'),
		password: text('password'),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [index('account_user_id_idx').on(table.userId)]
);

/**
 * Pending email codes and passkey challenges. The identifier is unique, which
 * Better Auth's own schema leaves to its generated primary keys; ours come from
 * the database, so the index keeps one row per identifier and makes a second
 * concurrent request find the first one's row.
 */
export const verification = pgTable(
	'verification',
	{
		id: id(),
		identifier: text('identifier').notNull(),
		value: text('value').notNull(),
		expiresAt: timestamptz('expires_at').notNull(),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [uniqueIndex('verification_identifier_idx').on(table.identifier)]
);

/**
 * Public keys of a person's passkeys. Better Auth keeps no `updated_at` here,
 * although `counter` changes at every sign-in. A credential id is unique, so a
 * sign-in can never be attributed to two people.
 */
export const passkey = pgTable(
	'passkey',
	{
		id: id(),
		name: text('name'),
		publicKey: text('public_key').notNull(),
		userId: uuid('user_id')
			.notNull()
			.references(() => user.id, { onDelete: 'cascade' }),
		credentialID: text('credential_id').notNull(),
		counter: integer('counter').notNull(),
		deviceType: text('device_type').notNull(),
		backedUp: boolean('backed_up').notNull(),
		transports: text('transports'),
		aaguid: text('aaguid'),
		createdAt: createdAt()
	},
	(table) => [
		index('passkey_user_id_idx').on(table.userId),
		uniqueIndex('passkey_credential_id_idx').on(table.credentialID)
	]
);
