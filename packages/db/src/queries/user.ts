import { eq } from 'drizzle-orm';
import type { Executor } from '../client';
import { user } from '../schema';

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
