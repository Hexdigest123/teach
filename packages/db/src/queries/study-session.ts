import type { AttemptMode } from '@teach/core';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Executor } from '../client';
import { studySession } from '../schema';
import type { Versioned } from '../schema';

export type StudySession = typeof studySession.$inferSelect;

export interface NewStudySession {
	userId: string;
	courseId: string;
	mode: AttemptMode;
	/** The composed queue. Defaults to an empty one. */
	plan?: Versioned;
}

export async function startStudySession(
	db: Executor,
	input: NewStudySession
): Promise<StudySession> {
	const [row] = await db.insert(studySession).values(input).returning();
	return row!;
}

/**
 * The session that follows another: the one whose plan names it as its `parent`, the first if
 * there were ever two. Undefined when none was started.
 */
export async function findFollowerSession(
	db: Executor,
	parent: Pick<StudySession, 'id' | 'userId' | 'courseId'>
): Promise<StudySession | undefined> {
	const [row] = await db
		.select()
		.from(studySession)
		.where(
			and(
				eq(studySession.userId, parent.userId),
				eq(studySession.courseId, parent.courseId),
				sql`${studySession.plan}->>'parent' = ${parent.id}`
			)
		)
		.orderBy(studySession.startedAt, studySession.id)
		.limit(1);
	return row;
}

/**
 * Starts the session that follows `parent` (its plan names the parent), once: the parent's row is
 * locked for the transaction, so that two requests finishing the same session at once (a double
 * submit, two tabs) start one follower, and the later one gets the follower the first started.
 */
export async function startFollowerSession(
	db: Executor,
	parent: Pick<StudySession, 'id' | 'userId' | 'courseId'>,
	input: NewStudySession
): Promise<StudySession> {
	return db.transaction(async (tx) => {
		await tx
			.select({ id: studySession.id })
			.from(studySession)
			.where(eq(studySession.id, parent.id))
			.for('update');
		return (await findFollowerSession(tx, parent)) ?? startStudySession(tx, input);
	});
}

export async function findStudySession(
	db: Executor,
	id: string
): Promise<StudySession | undefined> {
	const [row] = await db.select().from(studySession).where(eq(studySession.id, id)).limit(1);
	return row;
}

/** The learner's sessions in a course, newest first. */
export async function listStudySessions(
	db: Executor,
	userId: string,
	courseId: string,
	limit = 50
): Promise<StudySession[]> {
	return db
		.select()
		.from(studySession)
		.where(and(eq(studySession.userId, userId), eq(studySession.courseId, courseId)))
		.orderBy(desc(studySession.startedAt), desc(studySession.id))
		.limit(limit);
}

/**
 * Ends a session. `finished` is true when every task of the plan was answered or skipped; a
 * session left early has `ended_at` only. Ending twice keeps the first end.
 */
export async function endStudySession(
	db: Executor,
	id: string,
	options: { finished: boolean }
): Promise<StudySession | undefined> {
	const now = new Date();
	const [row] = await db
		.update(studySession)
		.set({ endedAt: now, finishedAt: options.finished ? now : null })
		.where(and(eq(studySession.id, id), isNull(studySession.endedAt)))
		.returning();
	return row ?? findStudySession(db, id);
}
