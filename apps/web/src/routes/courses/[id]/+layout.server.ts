import { getEnrollmentSettings } from '@teach/db';
import { requireMember } from '#lib/server/courses/access.ts';
import { courseDeps } from '#lib/server/courses/services.ts';
import { actionOfCourseRoute } from '#lib/server/courses/route-actions.ts';
import { visibleCourseTabs } from '#lib/courses/tabs.ts';
import type { LayoutServerLoad } from './$types';

/** What every page of a course shows: the title, the status and the tabs the role may open. */
export const load: LayoutServerLoad = async (event) => {
	const { db } = courseDeps();
	const { user, membership, role } = await requireMember(db, event, event.params.id);
	const enrolment = await getEnrollmentSettings(db, user.id, membership.course.id);
	return {
		course: {
			id: membership.course.id,
			title: membership.course.title,
			status: membership.course.status
		},
		courseRole: role,
		courseAccent: enrolment.accent,
		courseTabs: visibleCourseTabs(role, actionOfCourseRoute)
	};
};
