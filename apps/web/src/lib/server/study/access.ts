import { error } from '@sveltejs/kit';
import {
	findStudySession,
	type Course,
	type Db,
	type StudySession
} from '@teach/db';
import { memberMayDo } from '../courses/access.ts';
import type { ContentLanguage } from '../markdown.ts';

/**
 * The course a person may study: any member of it, whatever their role. A course that does not
 * exist and one the person does not belong to are the same 404, so that the answer tells
 * nothing about other people's courses.
 */
export async function studiedCourse(
	db: Db,
	user: { id: string } | null,
	courseId: string
): Promise<Course> {
	if (user === null) error(401, 'Sign in to continue');
	return (await memberMayDo(db, user, courseId, 'study')).membership.course;
}

/** The language of the content of a course, which the rendered task text follows. */
export const contentLanguage = (course: Pick<Course, 'locale'>): ContentLanguage =>
	course.locale === 'de' ? 'de' : 'en';

/** The session of a person in a course, or a 404 that says the same for every other case. */
export async function ownedSession(
	db: Db,
	user: { id: string },
	course: Course,
	sessionId: string
): Promise<StudySession> {
	const session = /^[0-9a-f-]{36}$/i.test(sessionId)
		? await findStudySession(db, sessionId)
		: undefined;
	if (!session || session.userId !== user.id || session.courseId !== course.id) {
		error(404, 'Not found');
	}
	return session;
}
