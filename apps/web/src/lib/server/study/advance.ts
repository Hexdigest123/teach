import {
	endStudySession,
	listSessionAttempts,
	listStudySessions,
	startStudySession,
	type Course,
	type Db,
	type StudySession
} from '@teach/db';
import { countSessionInGame } from '../game/count.ts';
import { finishTestOut, nextLessonRound } from './lesson.ts';
import { parsePlan, planJson, planOfSegment } from './plan.ts';
import { relearningAfter } from './relearning.ts';

/**
 * The path a finished day ends on; the summary of the session is a screen of its own.
 * `session` is the session that finished last.
 */
export const summaryPath = (courseId: string, sessionId: string): string =>
	`/courses/${courseId}/study/summary?session=${sessionId}`;

/**
 * Ends a session whose tasks are done and opens the one that follows in a composed day, if
 * there is one. Asking again gives the same session: the follower is found by its `parent`.
 * A check session of a composed day is followed first by relearning on the skills whose check
 * failed, then by the rest of the day. A session ended here is counted in the game layer (its
 * goal day, streak and quests), so a session in the middle of a day counts without a summary.
 * A round of a lesson of the lesson path is followed by the next round while tasks are still
 * wrong, and records the pass of its node when none is; a test-out records its passes.
 */
export async function advanceFrom(
	db: Db,
	course: Pick<Course, 'id' | 'policyVersion'>,
	session: StudySession
): Promise<StudySession | null> {
	if (session.endedAt === null) {
		await endStudySession(db, session.id, { finished: true });
		const attempts = await listSessionAttempts(db, session.id);
		await countSessionInGame(
			db,
			session.id,
			attempts.filter((attempt) => attempt.outcome !== 'pending').map((attempt) => attempt.id)
		);
	}
	const plan = parsePlan(session.plan);
	const recent = await listStudySessions(db, session.userId, course.id, 8);
	const existing = recent.find((other) => parsePlan(other.plan).parent === session.id);
	if (existing) return existing;
	// The lesson path: a test-out ends as it is; a lesson goes on with its next round, if any.
	if (plan.testOut) {
		await finishTestOut(db, session, plan.testOut);
		return null;
	}
	if (plan.lesson) return nextLessonRound(db, session, plan, plan.lesson);
	const segments = [...(await relearningAfter(db, course, session)), ...plan.rest];
	if (segments.length === 0) return null;
	const [segment, ...rest] = segments;
	return startStudySession(db, {
		userId: session.userId,
		courseId: course.id,
		mode: segment.mode,
		plan: planJson({ ...planOfSegment(segment, rest, segment.count), parent: session.id })
	});
}
