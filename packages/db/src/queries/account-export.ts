import { and, desc, eq, inArray, lt, or } from 'drizzle-orm';
import type { Executor } from '../client';
import { accountExport } from '../schema';

export type AccountExport = typeof accountExport.$inferSelect;

/** The key of the archive of an export in storage. */
export const exportKey = (userId: string, exportId: string): string =>
	`exports/${userId}/${exportId}.zip`;

/**
 * Starts an export for a person, or returns the one that is waiting or being built: a second click
 * does not start a second archive.
 */
export async function requestAccountExport(
	db: Executor,
	userId: string
): Promise<{ export: AccountExport; created: boolean }> {
	const [open] = await db
		.select()
		.from(accountExport)
		.where(
			and(eq(accountExport.userId, userId), inArray(accountExport.status, ['queued', 'building']))
		)
		.orderBy(desc(accountExport.createdAt))
		.limit(1);
	if (open) return { export: open, created: false };
	const [row] = await db.insert(accountExport).values({ userId }).returning();
	if (!row) throw new Error('account_export_not_created');
	return { export: row, created: true };
}

/** The exports of a person, newest first. */
export async function listAccountExports(
	db: Executor,
	userId: string,
	limit = 5
): Promise<AccountExport[]> {
	return db
		.select()
		.from(accountExport)
		.where(eq(accountExport.userId, userId))
		.orderBy(desc(accountExport.createdAt), desc(accountExport.id))
		.limit(limit);
}

/** An export of this person, or nothing: another person's id is not found. */
export async function findAccountExport(
	db: Executor,
	userId: string,
	exportId: string
): Promise<AccountExport | undefined> {
	const [row] = await db
		.select()
		.from(accountExport)
		.where(and(eq(accountExport.id, exportId), eq(accountExport.userId, userId)));
	return row;
}

/** The export by id alone, for the worker that builds it. */
export async function findAccountExportById(
	db: Executor,
	exportId: string
): Promise<AccountExport | undefined> {
	const [row] = await db.select().from(accountExport).where(eq(accountExport.id, exportId));
	return row;
}

export async function markExportBuilding(db: Executor, exportId: string): Promise<void> {
	await db
		.update(accountExport)
		.set({ status: 'building' })
		.where(
			and(eq(accountExport.id, exportId), inArray(accountExport.status, ['queued', 'building']))
		);
}

export async function markExportReady(
	db: Executor,
	exportId: string,
	file: { key: string; bytes: number; readyAt: Date; expiresAt: Date }
): Promise<void> {
	await db
		.update(accountExport)
		.set({
			status: 'ready',
			storageKey: file.key,
			bytes: file.bytes,
			readyAt: file.readyAt,
			expiresAt: file.expiresAt,
			failure: null
		})
		.where(eq(accountExport.id, exportId));
}

export async function markExportFailed(
	db: Executor,
	exportId: string,
	reason: string
): Promise<void> {
	await db
		.update(accountExport)
		.set({ status: 'failed', failure: reason.slice(0, 80) })
		.where(eq(accountExport.id, exportId));
}

/** Exports past their time, and failed ones a day old: their rows and files are to go. */
export async function listExpiredExports(db: Executor, now: Date): Promise<AccountExport[]> {
	const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
	return db
		.select()
		.from(accountExport)
		.where(
			or(
				and(eq(accountExport.status, 'ready'), lt(accountExport.expiresAt, now)),
				and(
					inArray(accountExport.status, ['failed', 'queued', 'building']),
					lt(accountExport.createdAt, dayAgo)
				)
			)
		);
}

export async function deleteAccountExports(db: Executor, ids: string[]): Promise<void> {
	if (ids.length === 0) return;
	await db.delete(accountExport).where(inArray(accountExport.id, ids));
}
