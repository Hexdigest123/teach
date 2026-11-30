import { canDoInCourse, type CourseAction, type CourseMemberRole } from '@teach/core';
import type { IconName } from '#lib/components/icons.ts';
import { m } from '#lib/paraglide/messages.js';

/** The pages of a course that have a tab, in the order of the tab bar. */
export const courseTabKeys = [
	'overview',
	'study',
	'progress',
	'skills',
	'sources',
	'review',
	'mock',
	'people',
	'board',
	'statistics',
	'settings'
] as const;

export type CourseTabKey = (typeof courseTabKeys)[number];

export interface CourseTabDefinition {
	/** The route the tab opens; the central guard table says which action opens it. */
	route: string;
	/** Where the tab leads, for routes whose address is not the route's own. */
	path: string;
	icon: IconName;
	label: () => string;
	/** The tab is the current one for these address prefixes, below `/courses/<id>`. */
	owns: readonly string[];
}

/** What each tab opens. The roles that may open it are not here: they come from the guard table. */
export const courseTabs: Readonly<Record<CourseTabKey, CourseTabDefinition>> = {
	overview: {
		route: '/courses/[id]',
		path: '',
		icon: 'home',
		label: () => m.progress_nav_overview(),
		owns: []
	},
	study: {
		route: '/courses/[id]/study',
		path: '/study',
		icon: 'practice',
		label: () => m.coursenav_study(),
		owns: ['/study']
	},
	progress: {
		route: '/courses/[id]/progress',
		path: '/progress',
		icon: 'forecast',
		label: () => m.progress_nav_progress(),
		owns: ['/progress']
	},
	skills: {
		route: '/courses/[id]/skills',
		path: '/skills',
		icon: 'view-path',
		label: () => m.progress_nav_skills(),
		owns: ['/skills']
	},
	sources: {
		route: '/courses/[id]/sources',
		path: '/sources',
		icon: 'file',
		label: () => m.coursenav_sources(),
		owns: ['/sources', '/processing', '/files']
	},
	review: {
		route: '/courses/[id]/review',
		path: '/review',
		icon: 'review',
		label: () => m.coursenav_review(),
		owns: ['/review']
	},
	mock: {
		route: '/courses/[id]/mock',
		path: '/mock',
		icon: 'exam',
		label: () => m.coursenav_mock(),
		owns: ['/mock']
	},
	people: {
		route: '/courses/[id]/members',
		path: '/members',
		icon: 'users',
		label: () => m.coursenav_people(),
		owns: ['/members']
	},
	board: {
		route: '/courses/[id]/board',
		path: '/board',
		icon: 'board',
		label: () => m.coursenav_board(),
		owns: ['/board']
	},
	statistics: {
		route: '/courses/[id]/statistics',
		path: '/statistics',
		icon: 'statistics',
		label: () => m.coursenav_statistics(),
		owns: ['/statistics']
	},
	settings: {
		route: '/courses/[id]/settings',
		path: '/settings',
		icon: 'settings',
		label: () => m.progress_nav_settings(),
		owns: ['/settings']
	}
};

/**
 * The tabs a role may open: the tabs whose route asks an action the role may do. `actionOfRoute`
 * is `actionOfCourseRoute` of the central guard table (`route-actions.ts`), so that a tab is
 * shown exactly when the route behind it lets the person in.
 */
export function visibleCourseTabs(
	role: CourseMemberRole,
	actionOfRoute: (routeId: string) => CourseAction | undefined
): CourseTabKey[] {
	return courseTabKeys.filter((key) => {
		const action = actionOfRoute(courseTabs[key].route);
		return action !== undefined && canDoInCourse(role, action);
	});
}

/** The tab that the address belongs to, or null (the authoring screens have none). */
export function currentCourseTab(pathname: string, courseId: string): CourseTabKey | null {
	const rest = pathname.slice(`/courses/${courseId}`.length).replace(/\/+$/, '');
	if (rest === '') return 'overview';
	for (const key of courseTabKeys) {
		if (courseTabs[key].owns.some((prefix) => rest === prefix || rest.startsWith(`${prefix}/`))) {
			return key;
		}
	}
	return null;
}
