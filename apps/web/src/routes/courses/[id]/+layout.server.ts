import { getEnrollmentSettings } from '@teach/db';
import { requireMember } from '#lib/server/courses/access.ts';
import { daysUntil } from '#lib/server/courses/dates.ts';
import { courseDeps } from '#lib/server/courses/services.ts';
import { actionOfCourseRoute } from '#lib/server/courses/route-actions.ts';
import { mayManageCourse, visibleLearnTabs, visibleManageGroups } from '#lib/courses/nav.ts';
import type { LayoutServerLoad } from './$types';

/**
 * What every page of a course shows: the title, the subject, the status, the exam and the days to
 * it, the tabs of learning the role may open and, for the people who build the course, the
 * sections of managing it.
 */
export const load: LayoutServerLoad = async (event) => {
	const deps = courseDeps();
	const { user, membership, role } = await requireMember(deps.db, event, event.params.id);
	const enrolment = await getEnrollmentSettings(deps.db, user.id, membership.course.id);
	const today = (deps.now ?? (() => new Date()))();
	return {
		course: {
			id: membership.course.id,
			title: membership.course.title,
			subject: membership.course.subject,
			status: membership.course.status
		},
		courseRole: role,
		courseAccent: enrolment.accent,
		courseExam: {
			date: membership.examDate,
			daysRemaining: daysUntil(membership.examDate, today, user.timeZone)
		},
		courseNav: {
			learn: visibleLearnTabs(role, actionOfCourseRoute),
			manage: visibleManageGroups(role, actionOfCourseRoute),
			mayManage: mayManageCourse(role)
		}
	};
};
