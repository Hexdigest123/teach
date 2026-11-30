import { error } from '@sveltejs/kit';
import { canDoInCourse } from '@teach/core';
import { findMembership, type Course, type Db } from '@teach/db';
import { isId } from '../courses/access.ts';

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
	if (!isId(courseId)) error(404, 'Not found');
	const membership = await findMembership(db, courseId, user.id);
	if (membership === undefined) error(404, 'Not found');
	if (!canDoInCourse(membership.role, 'study')) error(403, 'Your role may not do this');
	return membership.course;
}
