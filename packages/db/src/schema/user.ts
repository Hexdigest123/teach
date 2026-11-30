import {
	gameModes,
	locales,
	userRoles,
	type GameMode,
	type Locale,
	type UserRole
} from '@teach/core';
import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, text } from 'drizzle-orm/pg-core';
import { createdAt, id, isOneOf, updatedAt } from './columns';

/**
 * A person with an account. Better Auth owns the shape of the first columns
 * and reads and writes them by these property names; `role`, `locale` and
 * `time_zone` are the app's own. Accounts are created only by accepting an
 * invitation.
 *
 * Addresses are stored in lower case, because Better Auth looks them up that way.
 */
export const user = pgTable(
	'user',
	{
		id: id(),
		name: text('name').notNull(),
		email: text('email').notNull().unique(),
		emailVerified: boolean('email_verified').notNull().default(false),
		image: text('image'),
		role: text('role').$type<UserRole>().notNull().default('member'),
		locale: text('locale').$type<Locale>().notNull().default('de'),
		timeZone: text('time_zone').notNull().default('UTC'),
		/** How much of the game layer this person sees. */
		gameMode: text('game_mode').$type<GameMode>().notNull().default('full'),
		soundEffects: boolean('sound_effects').notNull().default(false),
		createdAt: createdAt(),
		updatedAt: updatedAt()
	},
	(table) => [
		check('user_email_lowercase', sql`${table.email} = lower(${table.email})`),
		check('user_role', isOneOf(table.role, userRoles)),
		check('user_locale', isOneOf(table.locale, locales)),
		check('user_game_mode', isOneOf(table.gameMode, gameModes))
	]
);
