import { desc, eq } from 'drizzle-orm';
import type { Executor } from '../client';
import { policy, type Versioned } from '../schema';

export type Policy = typeof policy.$inferSelect;

export interface NewPolicy {
	version: number;
	params: Versioned;
	note?: string;
}

/** Adds a version. Existing versions are never changed. */
export async function insertPolicy(db: Executor, row: NewPolicy): Promise<void> {
	await db.insert(policy).values(row);
}

export async function getLatestPolicy(db: Executor): Promise<Policy | undefined> {
	const rows = await db.select().from(policy).orderBy(desc(policy.version)).limit(1);
	return rows[0];
}

export async function getPolicy(db: Executor, version: number): Promise<Policy | undefined> {
	const [row] = await db.select().from(policy).where(eq(policy.version, version)).limit(1);
	return row;
}
