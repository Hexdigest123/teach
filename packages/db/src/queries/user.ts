import type { UserRole } from '@teach/core';
import { and, count, desc, eq, ilike, ne, or, sql, type SQL } from 'drizzle-orm';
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

/** Why a change to an account was refused. */
export type UserErrorCode = 'not_found' | 'last_admin';

export class UserError extends Error {
	readonly code: UserErrorCode;

	constructor(code: UserErrorCode) {
		super(`Change to the account refused: ${code}`);
		this.name = 'UserError';
		this.code = code;
	}
}

/** The id of every account, oldest first. */
export async function listUserIds(db: Executor): Promise<string[]> {
	const rows = await db.select({ id: user.id }).from(user).orderBy(user.createdAt, user.id);
	return rows.map((row) => row.id);
}

/**
 * Gives a person a role. Taking the role of the last admin away is refused (`last_admin`),
 * however many changes run at once: they take turns, so that two admins cannot demote each
 * other at the same moment and leave nobody. A person who has the role already is
 * left as they are, and `changed` says so. Sessions hold a copy of the role, so whoever
 * changes it also ends the sessions of the person.
 */
export async function setUserRole(
	db: Executor,
	userId: string,
	role: UserRole
): Promise<{ user: UserSummary; previous: UserRole; changed: boolean }> {
	return db.transaction(async (tx) => {
		await tx.execute(sql`select pg_advisory_xact_lock(hashtext('user-role'))`);
		const [current] = await tx
			.select(summaryColumns)
			.from(user)
			.where(eq(user.id, userId))
			.for('update');
		if (!current) throw new UserError('not_found');
		if (current.role === role) return { user: current, previous: current.role, changed: false };

		if (current.role === 'admin') {
			const [others] = await tx
				.select({ total: count() })
				.from(user)
				.where(and(eq(user.role, 'admin'), ne(user.id, userId)));
			if ((others?.total ?? 0) === 0) throw new UserError('last_admin');
		}
		const [changed] = await tx
			.update(user)
			.set({ role })
			.where(eq(user.id, userId))
			.returning(summaryColumns);
		if (!changed) throw new Error('The role was not changed');
		return { user: changed, previous: current.role, changed: true };
	});
}
