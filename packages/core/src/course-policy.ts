import type { CourseMemberRole } from './source';

/**
 * Everything a person can do in one course, named once. Every route that touches a course asks
 * `canDoInCourse` through one guard in the web app (`requireCourseAction`), so a new route
 * chooses an action from this list and never invents a role check of its own.
 */
export const courseActions = [
	/** Open the course and read what a member may read: its title, skills, items without keys. */
	'view',
	/** Take checks and practice, with the person's own data. */
	'study',
	/** Change skills, templates and items; review drafts. */
	'edit_content',
	/** Add, classify and remove source files. */
	'manage_sources',
	/** See the aggregate statistics of items: counts and rates, never one person's answers. */
	'view_statistics',
	/** Invite people, change roles, remove members, withdraw invitations. */
	'manage_members',
	/** Change the course's name and settings that belong to all members; archive it. */
	'manage_course',
	/** Delete the course for everyone. */
	'delete_course',
	/** Leave the course. The owner cannot: ownership is handed over or the course deleted. */
	'leave',
	/** Join and leave the weekly board, and see it once joined. */
	'use_board'
] as const;
export type CourseAction = (typeof courseActions)[number];

const everyone = ['owner', 'editor', 'learner'] as const satisfies readonly CourseMemberRole[];
const builders = ['owner', 'editor'] as const satisfies readonly CourseMemberRole[];
const owner = ['owner'] as const satisfies readonly CourseMemberRole[];

/** The roles that may do each action. A person who is no member of the course may do nothing. */
export const courseAllowedRoles: Readonly<Record<CourseAction, readonly CourseMemberRole[]>> = {
	view: everyone,
	study: everyone,
	edit_content: builders,
	manage_sources: builders,
	view_statistics: builders,
	manage_members: owner,
	manage_course: owner,
	delete_course: owner,
	leave: ['editor', 'learner'],
	use_board: everyone
};

/** Whether `role` may do `action`; no role (not a member) never may. */
export function canDoInCourse(
	role: CourseMemberRole | null | undefined,
	action: CourseAction
): boolean {
	if (role === null || role === undefined) return false;
	return courseAllowedRoles[action].includes(role);
}

/** The roles an owner can give by invitation or by changing a member. */
export const assignableRoles = ['editor', 'learner'] as const satisfies readonly CourseMemberRole[];
