import type { UserRole } from '@teach/core';
import { and, count, desc, eq, ilike, or, sql, type SQL } from 'drizzle-orm';
import type { Executor } from '../client';
import { passkey, user } from '../schema';
import { containsPattern } from './search';

/** The part of a user that sign-in and mail need. */
export type UserSummary = Pick<
	typeof user.$inferSelect,
	'id' | 'email' | 'name' | 'role' | 'locale' | 'timeZone'
>;

const summaryColumns = {
	id: user.id,
	email: user.email,
	name: user.name,
	role: user.role,
	locale: user.locale,
	timeZone: user.timeZone
};

/** The address must be normalised: lower case, as stored. */
export async function findUserByEmail(
	db: Executor,
	email: string
): Promise<UserSummary | undefined> {
	const [row] = await db.select(summaryColumns).from(user).where(eq(user.email, email)).limit(1);
	return row;
}

export async function findUserById(db: Executor, id: string): Promise<UserSummary | undefined> {
	const [row] = await db.select(summaryColumns).from(user).where(eq(user.id, id)).limit(1);
	return row;
}

/** Whether any admin account exists. */
export async function hasAdmin(db: Executor): Promise<boolean> {
	const [row] = await db.select({ id: user.id }).from(user).where(eq(user.role, 'admin')).limit(1);
	return row !== undefined;
}

export interface UserCounts {
	total: number;
	admins: number;
}

/** How many accounts there are, and how many of them are admins. */
export async function countUsers(db: Executor): Promise<UserCounts> {
	const [row] = await db
		.select({
			total: count(),
			admins: sql<number>`count(*) filter (where ${user.role} = 'admin')`.mapWith(Number)
		})
		.from(user);
	return { total: row?.total ?? 0, admins: row?.admins ?? 0 };
}

export interface UserListFilter {
	role?: UserRole;
	/** Only people whose name or address contains this text, in any case. */
	search?: string;
	/** Defaults to 50. */
	limit?: number;
}

export interface UserListItem {
	id: string;
	name: string;
	email: string;
	role: UserRole;
	locale: string;
	createdAt: Date;
	passkeys: number;
}

const DEFAULT_USER_LIMIT = 50;

/**
 * Accounts, newest first, with the number of passkeys each has, and how many accounts
 * match the filter in all.
 */
export async function listUsers(
	db: Executor,
	filter: UserListFilter = {}
): Promise<{ items: UserListItem[]; total: number }> {
	const search = filter.search?.trim() ?? '';
	const where: SQL | undefined = and(
		filter.role === undefined ? undefined : eq(user.role, filter.role),
		search === ''
			? undefined
			: or(ilike(user.email, containsPattern(search)), ilike(user.name, containsPattern(search)))
	);

	const items = await db
		.select({
			id: user.id,
			name: user.name,
			email: user.email,
			role: user.role,
			locale: user.locale,
			createdAt: user.createdAt,
			passkeys: count(passkey.id)
		})
		.from(user)
		.leftJoin(passkey, eq(passkey.userId, user.id))
		.where(where)
		.groupBy(user.id)
		.orderBy(desc(user.createdAt), desc(user.id))
		.limit(filter.limit ?? DEFAULT_USER_LIMIT);
	const [matching] = await db.select({ total: count() }).from(user).where(where);
	return { items, total: matching?.total ?? 0 };
}
