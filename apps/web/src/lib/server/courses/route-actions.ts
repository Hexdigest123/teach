import type { CourseAction } from '@teach/core';

/**
 * The action every route under `/courses/[id]` asks of the central guard (`memberMayDo` behind
 * `requireCourseAction`), by route id. The roles that may do an action are in
 * `courseAllowedRoles` (`@teach/core`) and nowhere else; a route that needs more than one action
 * (a page for everyone with actions for the owner) lists the one that opens it. A new course
 * route is a new line here, and `course-roles.spec.ts` walks the table against every role.
 */
export const courseRouteActions: Readonly<Record<string, CourseAction>> = {
	'/courses/[id]': 'view',
	'/courses/[id]/progress': 'view',
	'/courses/[id]/settings': 'view',
	'/courses/[id]/skills': 'view',
	'/courses/[id]/skills/list': 'view',
	'/courses/[id]/skills/map': 'view',
	'/courses/[id]/skills/[skillId]': 'view',
	'/courses/[id]/files/[docId]': 'view',
	'/courses/[id]/members': 'view',
	'/courses/[id]/board': 'use_board',
	'/courses/[id]/statistics': 'view_statistics',
	'/courses/[id]/practice': 'study',
	'/courses/[id]/study': 'study',
	'/courses/[id]/study/answer': 'study',
	'/courses/[id]/study/attempt/[attemptId]': 'study',
	'/courses/[id]/study/hint': 'study',
	'/courses/[id]/study/tutor': 'study',
	'/courses/[id]/study/passage/[passageId]': 'study',
	'/courses/[id]/study/summary': 'study',
	'/courses/[id]/study/proof': 'study',
	'/courses/[id]/study/proof/[itemId]': 'study',
	'/courses/[id]/study/proof/[itemId]/[attemptId]': 'study',
	'/courses/[id]/study/proof/[itemId]/answer': 'study',
	'/courses/[id]/study/proof/attempt/[attemptId]': 'study',
	'/courses/[id]/study/photo': 'study',
	'/courses/[id]/study/photo/upload': 'study',
	'/courses/[id]/study/photo/[captureId]': 'study',
	'/courses/[id]/study/photo/[captureId]/page/[page]': 'study',
	'/courses/[id]/study/photo/[captureId]/retry': 'study',
	'/courses/[id]/study/photo/[captureId]/confirm': 'study',
	'/courses/[id]/diagnose': 'study',
	'/courses/[id]/diagnose/answer': 'study',
	'/courses/[id]/introduce': 'study',
	'/courses/[id]/introduce/answer': 'study',
	'/courses/[id]/introduce/advance': 'study',
	'/courses/[id]/introduce/explain': 'study',
	'/courses/[id]/mock': 'study',
	'/courses/[id]/mock/[examId]': 'study',
	'/courses/[id]/mock/[examId]/answer': 'study',
	// A learner reports a problem with a task or a verdict.
	'/courses/[id]/flag': 'study',
	// The calibration exam is for the people who build the course.
	'/courses/[id]/mock/calibration': 'manage_sources',
	'/courses/[id]/sources': 'manage_sources',
	'/courses/[id]/sources/[docId]': 'manage_sources',
	'/courses/[id]/sources/[docId]/pages/[n]/image': 'manage_sources',
	'/courses/[id]/processing': 'manage_sources',
	'/courses/[id]/author': 'edit_content',
	'/courses/[id]/author/skills': 'edit_content',
	'/courses/[id]/author/skills/new': 'edit_content',
	'/courses/[id]/author/skills/[skillId]': 'edit_content',
	'/courses/[id]/author/templates': 'edit_content',
	'/courses/[id]/author/templates/new': 'edit_content',
	'/courses/[id]/author/templates/[templateId]': 'edit_content',
	'/courses/[id]/author/templates/[templateId]/edit': 'edit_content',
	'/courses/[id]/author/items': 'edit_content',
	'/courses/[id]/author/items/new': 'edit_content',
	'/courses/[id]/author/items/[itemId]': 'edit_content'
};

/** Routes under a prefix that all ask the same action: the review screens, behind one layout. */
export const courseRoutePrefixActions: Readonly<Record<string, CourseAction>> = {
	'/courses/[id]/review': 'manage_sources'
};

/**
 * Course routes that cannot ask a course action, and why: they run before the person is a member
 * or without a course.
 */
export const courseRoutesWithoutAction: Readonly<Record<string, string>> = {
	'/courses': 'the list of the courses of the person; it has no course',
	'/courses/new': 'creates a course, so there is no membership yet',
	'/courses/join/[token]': 'an invitation makes the person a member, so the role is not known yet'
};

/** The action of a course route, or undefined for a route that has none. */
export function actionOfCourseRoute(routeId: string): CourseAction | undefined {
	const own = courseRouteActions[routeId];
	if (own !== undefined) return own;
	for (const [prefix, action] of Object.entries(courseRoutePrefixActions)) {
		if (routeId === prefix || routeId.startsWith(`${prefix}/`)) return action;
	}
	return undefined;
}
