import { error, type RequestEvent } from '@sveltejs/kit';
import { canAuthor, type AuthoringRole, type GatePorts } from '@teach/core';
import { findCourse, findMembership, type Actor, type Course, type Db } from '@teach/db';
import { requireUser, type GuardEvent } from '../auth/guard.ts';
import type { SessionUser } from '../auth/types.ts';

/** What the authoring routes read of a request. */
export type AuthorEvent = Pick<
	RequestEvent,
	'locals' | 'url' | 'request' | 'isDataRequest' | 'getClientAddress'
>;

export interface AuthorDeps {
	db: Db;
	/** The role of a person in a course, or undefined when they are not a member of it. */
	roleOf: (courseId: string, userId: string) => Promise<string | undefined>;
	/** The verifier and the runner, as the gates use them. Made when a run starts. */
	gatePorts: () => Promise<GatePorts>;
	actorOf: (event: AuthorEvent) => Actor;
	/**
	 * What follows an approval of templates: the first variants are queued and the publication of the
	 * course is looked at. Left out in tests that do not need it. A failure here never undoes the approval.
	 */
	afterApprove?: (input: {
		courseId: string;
		templateIds: string[];
		userId: string;
	}) => Promise<void>;
	clock?: () => number;
}

/** The role of a person in a course from the membership table; undefined for somebody who is not a member. */
export const memberRole =
	(db: Db): AuthorDeps['roleOf'] =>
	async (courseId, userId) =>
		(await findMembership(db, courseId, userId))?.role;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isId(value: string | undefined): value is string {
	return value !== undefined && uuidPattern.test(value);
}

export interface AuthorAccess {
	user: SessionUser;
	role: AuthoringRole;
	course: Course;
}

/**
 * The course for a person who may author in it. Nobody signed in is sent to sign in (or gets a
 * 401 for JSON); someone who is not a member gets the answer of a course that does not exist;
 * a member who only learns gets a 403. Every load and every action asks for it itself, because
 * an action does not run the loads of its layout.
 */
export async function requireAuthor(
	deps: AuthorDeps,
	event: GuardEvent,
	courseId: string | undefined
): Promise<AuthorAccess> {
	const user = requireUser(event);
	if (!isId(courseId)) error(404, 'Not found');
	const [course, role] = await Promise.all([
		findCourse(deps.db, courseId),
		deps.roleOf(courseId, user.id)
	]);
	if (course === undefined || course.deletedAt !== null || role === undefined)
		error(404, 'Not found');
	if (!canAuthor(role)) error(403, 'Only the people who build the course may do this');
	return { user, role, course };
}
