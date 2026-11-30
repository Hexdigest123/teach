import { error, type RequestEvent } from '@sveltejs/kit';
import { canManageSources, type CourseMemberRole } from '@teach/core';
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

export interface CourseAccess {
	user: SessionUser;
	membership: Membership;
	role: CourseMemberRole;
}

/**
 * The course for the signed-in person. Someone who is not a member gets the answer of a course
 * that does not exist: 404, and nothing that says which of the two it is.
 */
export async function requireMember(
	db: Db,
	event: GuardEvent,
	courseId: string
): Promise<CourseAccess> {
	const user = requireUser(event);
	if (!isId(courseId)) error(404, 'Not found');
	const membership = await findMembership(db, courseId, user.id);
	if (membership === undefined) error(404, 'Not found');
	return { user, membership, role: membership.role };
}

/** As `requireMember`, for the people who add and classify sources: a learner gets a 403. */
export async function requireSourceManager(
	db: Db,
	event: GuardEvent,
	courseId: string
): Promise<CourseAccess> {
	const access = await requireMember(db, event, courseId);
	if (!canManageSources(access.role))
		error(403, 'Only the people who build the course may do this');
	return access;
}

/** The owner changes what the course is called and archives it. */
export async function requireOwner(
	db: Db,
	event: GuardEvent,
	courseId: string
): Promise<CourseAccess> {
	const access = await requireMember(db, event, courseId);
	if (access.role !== 'owner') error(403, 'Only the owner may do this');
	return access;
}
