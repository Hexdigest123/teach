import { applyAttemptXp, countFinishedSession, type Db } from '@teach/db';

/**
 * Counts a session that was just finished in the game tables: the XP of its attempts, then the
 * session itself (its milestone, its goal day and streak, the quests of the day). Every write is
 * keyed, so the summary counting it again, or a rebuild from the log, leaves the same rows. The
 * game layer is read-only toward the rest of the system: if it fails, the session stays as it
 * ended and the rebuild or the summary counts it later.
 */
export async function countSessionInGame(
	db: Db,
	sessionId: string,
	attemptIds: readonly string[] = []
): Promise<void> {
	try {
		for (const id of attemptIds) await applyAttemptXp(db, id);
		await countFinishedSession(db, sessionId);
	} catch {
		// Counted by the summary or the next rebuild.
	}
}
