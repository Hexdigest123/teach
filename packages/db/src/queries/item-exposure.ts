import { and, eq, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { attempt, itemExposure, type ExposureKind } from '../schema';

/**
 * Records that the learner saw an item without answering it (a worked example read in an
 * introduction). Seeing it again moves the time forward; the row stays one per learner and item.
 */
export async function recordExposure(
	db: Executor,
	input: { userId: string; courseId: string; itemId: string; kind: ExposureKind; at?: Date }
): Promise<void> {
	const at = input.at ?? new Date();
	await db
		.insert(itemExposure)
		.values({ ...input, seenAt: at })
		.onConflictDoUpdate({
			target: [itemExposure.userId, itemExposure.itemId],
			set: { seenAt: sql`greatest(${itemExposure.seenAt}, excluded.seen_at)` }
		});
}

/** The items the learner has seen in a course with the last time: read worked examples. */
export async function lastExposureTimes(
	db: Executor,
	userId: string,
	courseId: string
): Promise<Map<string, number>> {
	const rows = await db
		.select({ itemId: itemExposure.itemId, at: itemExposure.seenAt })
		.from(itemExposure)
		.where(and(eq(itemExposure.userId, userId), eq(itemExposure.courseId, courseId)));
	return new Map(rows.map((row) => [row.itemId, new Date(row.at).getTime()]));
}

/** The items the learner has answered in any mode or read as a worked example. */
export async function listSeenItemIds(
	db: Executor,
	userId: string,
	courseId: string
): Promise<Set<string>> {
	const [answered, read] = await Promise.all([
		db
			.selectDistinct({ itemId: attempt.itemId })
			.from(attempt)
			.where(and(eq(attempt.userId, userId), eq(attempt.courseId, courseId))),
		lastExposureTimes(db, userId, courseId)
	]);
	return new Set([...answered.map((row) => row.itemId), ...read.keys()]);
}
