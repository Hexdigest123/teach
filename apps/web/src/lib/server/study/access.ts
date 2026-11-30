import { error } from '@sveltejs/kit';
import { findCourse, type Course, type Db } from '@teach/db';

/**
 * The course a person may study. Until course membership exists (M4) the owner is the only
 * learner; this function is the one place that changes then. A course that does not exist and
 * one that belongs to somebody else are the same 404, so that the answer tells nothing about
 * other people's courses.
 */
export async function studiedCourse(
	db: Db,
	user: { id: string } | null,
	courseId: string
): Promise<Course> {
	if (user === null) error(401, 'Sign in to continue');
	const course = /^[0-9a-f-]{36}$/i.test(courseId) ? await findCourse(db, courseId) : undefined;
	if (!course || course.ownerId !== user.id) error(404, 'Not found');
	return course;
}
