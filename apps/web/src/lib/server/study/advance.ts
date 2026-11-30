import {
	endStudySession,
	listStudySessions,
	startStudySession,
	type Course,
	type Db,
	type StudySession
} from '@teach/db';
import { parsePlan, planJson, planOfSegment } from './plan.ts';

/**
 * The path a finished day ends on; the summary of the session is a screen of its own.
 * `session` is the session that finished last.
 */
export const summaryPath = (courseId: string, sessionId: string): string =>
	`/courses/${courseId}/study/summary?session=${sessionId}`;

/**
 * Ends a session whose tasks are done and opens the one that follows in a composed day, if
 * there is one. Asking again gives the same session: the follower is found by its `parent`.
 */
export async function advanceFrom(
	db: Db,
	course: Pick<Course, 'id'>,
	session: StudySession
): Promise<StudySession | null> {
	if (session.endedAt === null) await endStudySession(db, session.id, { finished: true });
	const plan = parsePlan(session.plan);
	if (plan.rest.length === 0) return null;
	const recent = await listStudySessions(db, session.userId, course.id, 8);
	const existing = recent.find((other) => parsePlan(other.plan).parent === session.id);
	if (existing) return existing;
	const [segment, ...rest] = plan.rest;
	return startStudySession(db, {
		userId: session.userId,
		courseId: course.id,
		mode: segment.mode,
		plan: planJson({ ...planOfSegment(segment, rest, segment.count), parent: session.id })
	});
}
