import { error, type RequestEvent } from '@sveltejs/kit';
import { canDoInCourse, type CourseAction, type CourseMemberRole } from '@teach/core';
import { findMembership, type Db, type Membership } from '@teach/db';
import { requireUser, type GuardEvent } from '../auth/guard.ts';
import type { SessionUser } from '../auth/types.ts';

/** What the course routes read of a request. */
export type CourseEvent = Pick<RequestEvent, 'locals' | 'url' | 'request' | 'isDataRequest'>;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether the text can be the id of a row. Anything else is not found without asking the database. */
export function isId(value: string | undefined): value is string {
	return value !== undefined && uuidPattern.test(value);
}

export interface CourseAccess<U extends { id: string } = SessionUser> {
	user: U;
	membership: Membership;
	role: CourseMemberRole;
}

/**
 * THE guard of every course route: the signed-in person, their membership and the check that their
 * role may do `action` (the table is `courseAllowedRoles` in `@teach/core`). A person who is not a
 * member gets the answer of a course that does not exist, 404, and nothing that says which of the
 * two it is; a member whose role may not do the action gets 403. A new route names an action from
 * the table and calls this; it does not compare roles itself.
 */
export async function requireCourseAction(
	db: Db,
	event: GuardEvent,
	courseId: string,
	action: CourseAction
): Promise<CourseAccess> {
	return memberMayDo(db, requireUser(event), courseId, action);
}

/**
 * The same check for code that already has the person (the services behind the routes): not a
 * member is a 404, a role that may not do `action` a 403. `requireCourseAction`, the study
 * services, the authoring routes and the events stream all end here, so the table in `@teach/core`
 * is the only place a role is compared with an action.
 */
export async function memberMayDo<U extends { id: string }>(
	db: Db,
	user: U,
	courseId: string,
	action: CourseAction
): Promise<CourseAccess<U>> {
	if (!isId(courseId)) error(404, 'Not found');
	const membership = await findMembership(db, courseId, user.id);
	if (membership === undefined) error(404, 'Not found');
	if (!canDoInCourse(membership.role, action)) error(403, 'Your role may not do this');
	return { user, membership, role: membership.role };
}

/** Whether the person is a member whose role may do `action`; never throws. */
export async function mayDoInCourse(
	db: Db,
	userId: string,
	courseId: string,
	action: CourseAction
): Promise<boolean> {
	if (!isId(courseId)) return false;
	const membership = await findMembership(db, courseId, userId);
	return membership !== undefined && canDoInCourse(membership.role, action);
}

/** Any member of the course, whatever the role. */
export const requireMember = (db: Db, event: GuardEvent, courseId: string) =>
	requireCourseAction(db, event, courseId, 'view');

/** As `requireMember`, for the people who add and classify sources: a learner gets a 403. */
export const requireSourceManager = (db: Db, event: GuardEvent, courseId: string) =>
	requireCourseAction(db, event, courseId, 'manage_sources');

/** The owner changes what the course is called and archives it. */
export const requireOwner = (db: Db, event: GuardEvent, courseId: string) =>
	requireCourseAction(db, event, courseId, 'manage_course');
