import { canDoInCourse, type CourseAction, type CourseMemberRole } from '@teach/core';
import type { IconName } from '#lib/components/icons.ts';
import { m } from '#lib/paraglide/messages.js';

/**
 * The navigation of a course, in two areas. Learning: a bar with the lesson path (the home of the
 * course), the practice hub, progress, the mock exam and the board. Managing: a sidebar with the work of the people
 * who build the course. The roles that may open a page are not here: they come from the central
 * guard table (`courseRouteActions`), so that a link is shown exactly when its route lets the
 * person in.
 */
export interface CourseNavEntry {
	/** The route the entry opens; the guard table says which action opens it. */
	route: string;
	/** Where it leads, below `/courses/<id>`. */
	path: string;
	icon: IconName;
	label: () => string;
	/** The entry is the open one for these address prefixes, below `/courses/<id>`. */
	owns: readonly string[];
}

export const learnTabKeys = ['path', 'practice', 'progress', 'mock', 'board'] as const;
export type LearnTabKey = (typeof learnTabKeys)[number];

export const learnTabs: Readonly<Record<LearnTabKey, CourseNavEntry>> = {
	path: {
		route: '/courses/[id]',
		path: '',
		icon: 'view-path',
		label: () => m.home_nav_path(),
		// The lessons of the path are played in the study screens, and their summary is one too.
		owns: ['/study', '/diagnose', '/introduce']
	},
	practice: {
		route: '/courses/[id]/practice',
		path: '/practice',
		icon: 'practice',
		label: () => m.home_nav_practice(),
		owns: ['/practice']
	},
	progress: {
		route: '/courses/[id]/progress',
		path: '/progress',
		icon: 'forecast',
		label: () => m.progress_nav_progress(),
		// The skills are the detail behind the numbers of progress.
		owns: ['/progress', '/skills']
	},
	mock: {
		route: '/courses/[id]/mock',
		path: '/mock',
		icon: 'exam',
		label: () => m.coursenav_mock(),
		owns: ['/mock']
	},
	board: {
		route: '/courses/[id]/board',
		path: '/board',
		icon: 'board',
		label: () => m.coursenav_board(),
		owns: ['/board']
	}
};

export const manageGroupKeys = [
	'sources',
	'content',
	'authoring',
	'people',
	'statistics',
	'settings'
] as const;
export type ManageGroupKey = (typeof manageGroupKeys)[number];

export interface ManageGroup {
	label: () => string;
	entries: readonly CourseNavEntry[];
}

/** The work of building a course, grouped; a group of one entry is shown as that entry alone. */
export const manageGroups: Readonly<Record<ManageGroupKey, ManageGroup>> = {
	sources: {
		label: () => m.manage_group_sources(),
		entries: [
			{
				route: '/courses/[id]/sources',
				path: '/sources',
				icon: 'files',
				label: () => m.review_nav_sources(),
				owns: ['/sources', '/files']
			},
			{
				route: '/courses/[id]/processing',
				path: '/processing',
				icon: 'processing',
				label: () => m.review_nav_processing(),
				owns: ['/processing']
			}
		]
	},
	content: {
		label: () => m.manage_group_content(),
		entries: [
			{
				route: '/courses/[id]/review/graph',
				path: '/review/graph',
				icon: 'view-map',
				label: () => m.review_nav_graph(),
				// The address of the review alone leads to the skills.
				owns: ['/review/graph', '/review']
			},
			{
				route: '/courses/[id]/review/mapping',
				path: '/review/mapping',
				icon: 'tasks',
				label: () => m.review_nav_mapping(),
				owns: ['/review/mapping']
			},
			{
				route: '/courses/[id]/review/weights',
				path: '/review/weights',
				icon: 'weights',
				label: () => m.review_nav_weights(),
				owns: ['/review/weights']
			},
			{
				route: '/courses/[id]/review/templates',
				path: '/review/templates',
				icon: 'templates',
				label: () => m.review_nav_templates(),
				owns: ['/review/templates']
			},
			{
				route: '/courses/[id]/review/flags',
				path: '/review/flags',
				icon: 'flag',
				label: () => m.review_nav_flags(),
				owns: ['/review/flags']
			},
			{
				route: '/courses/[id]/review/coverage',
				path: '/review/coverage',
				icon: 'coverage',
				label: () => m.review_nav_coverage(),
				owns: ['/review/coverage']
			},
			{
				route: '/courses/[id]/review/statements',
				path: '/review/statements',
				icon: 'statements',
				label: () => m.review_nav_statements(),
				owns: ['/review/statements']
			},
			{
				route: '/courses/[id]/mock/calibration',
				path: '/mock/calibration',
				icon: 'calibration',
				label: () => m.manage_calibration(),
				owns: ['/mock/calibration']
			}
		]
	},
	authoring: {
		label: () => m.author_nav_label(),
		entries: [
			{
				route: '/courses/[id]/author/templates',
				path: '/author/templates',
				icon: 'templates',
				label: () => m.author_nav_templates(),
				owns: ['/author/templates', '/author']
			},
			{
				route: '/courses/[id]/author/items',
				path: '/author/items',
				icon: 'tasks',
				label: () => m.author_nav_items(),
				owns: ['/author/items']
			},
			{
				route: '/courses/[id]/author/skills',
				path: '/author/skills',
				icon: 'view-path',
				label: () => m.author_nav_skills(),
				owns: ['/author/skills']
			}
		]
	},
	people: {
		label: () => m.coursenav_people(),
		entries: [
			{
				route: '/courses/[id]/members',
				path: '/members',
				icon: 'users',
				label: () => m.coursenav_people(),
				owns: ['/members']
			}
		]
	},
	statistics: {
		label: () => m.coursenav_statistics(),
		entries: [
			{
				route: '/courses/[id]/statistics',
				path: '/statistics',
				icon: 'statistics',
				label: () => m.coursenav_statistics(),
				owns: ['/statistics']
			}
		]
	},
	settings: {
		label: () => m.progress_nav_settings(),
		entries: [
			{
				route: '/courses/[id]/settings',
				path: '/settings',
				icon: 'settings',
				label: () => m.progress_nav_settings(),
				owns: ['/settings']
			}
		]
	}
};

/** The actions that only the people who build a course may do: they open the manage area. */
const buildingActions: readonly CourseAction[] = [
	'manage_sources',
	'edit_content',
	'view_statistics',
	'manage_course'
];

export type ActionOfRoute = (routeId: string) => CourseAction | undefined;

const mayOpen = (role: CourseMemberRole, entry: CourseNavEntry, actionOfRoute: ActionOfRoute) => {
	const action = actionOfRoute(entry.route);
	return action !== undefined && canDoInCourse(role, action);
};

/** Whether the role builds the course, and so has the manage area. */
export const mayManageCourse = (role: CourseMemberRole): boolean =>
	buildingActions.some((action) => canDoInCourse(role, action));

/** The tabs of the learning bar that the role may open. */
export function visibleLearnTabs(
	role: CourseMemberRole,
	actionOfRoute: ActionOfRoute
): LearnTabKey[] {
	return learnTabKeys.filter((key) => mayOpen(role, learnTabs[key], actionOfRoute));
}

/** The groups of the manage area with the entries the role may open; none for a learner. */
export function visibleManageGroups(
	role: CourseMemberRole,
	actionOfRoute: ActionOfRoute
): { key: ManageGroupKey; entries: number[] }[] {
	if (!mayManageCourse(role)) return [];
	return manageGroupKeys
		.map((key) => ({
			key,
			entries: manageGroups[key].entries
				.map((entry, index) => (mayOpen(role, entry, actionOfRoute) ? index : -1))
				.filter((index) => index >= 0)
		}))
		.filter((group) => group.entries.length > 0);
}

/** One link of the sidebar of managing a course, as it is drawn. */
export interface ManageLink {
	path: string;
	href: string;
	icon: IconName;
	label: string;
	open: boolean;
}

/**
 * The groups of the sidebar as they are drawn: the label of each group, whether it is one entry
 * alone (drawn without the label), and its links below `courseHref`, the open one marked.
 */
export function manageNavLinks(
	courseHref: string,
	groups: readonly { key: ManageGroupKey; entries: readonly number[] }[],
	current: ManagePlace | null
): { key: ManageGroupKey; label: string; single: boolean; links: ManageLink[] }[] {
	return groups.map((group) => {
		const entries = manageGroups[group.key].entries;
		return {
			key: group.key,
			label: manageGroups[group.key].label(),
			single: entries.length === 1,
			links: group.entries.map((index) => ({
				path: entries[index].path,
				href: `${courseHref}${entries[index].path}`,
				icon: entries[index].icon,
				label: entries[index].label(),
				open: current?.group === group.key && current.entry === index
			}))
		};
	});
}

/** The address below the course, without a trailing slash: '' for the home of the course. */
export const courseRest = (pathname: string, courseId: string): string =>
	pathname.slice(`/courses/${courseId}`.length).replace(/\/+$/, '');

const owned = (rest: string, prefixes: readonly string[]) =>
	prefixes.some((prefix) => rest === prefix || rest.startsWith(`${prefix}/`));

/** Where an address is: the open entry of the manage area, by group and index. */
export interface ManagePlace {
	group: ManageGroupKey;
	entry: number;
}

/**
 * The entry of the manage area an address belongs to, or null. The longest prefix wins, so that
 * the calibration exam belongs to managing and not to the mock exams of the learner.
 */
export function currentManagePlace(rest: string): ManagePlace | null {
	let best: ManagePlace | null = null;
	let length = -1;
	for (const group of manageGroupKeys) {
		const entries = manageGroups[group].entries;
		for (let index = 0; index < entries.length; index += 1) {
			for (const prefix of entries[index].owns) {
				if (prefix.length > length && owned(rest, [prefix])) {
					best = { group, entry: index };
					length = prefix.length;
				}
			}
		}
	}
	return best;
}

/** The tab of the learning bar an address belongs to, or null. */
export function currentLearnTab(rest: string): LearnTabKey | null {
	if (rest === '') return 'path';
	return learnTabKeys.find((key) => owned(rest, learnTabs[key].owns)) ?? null;
}

/**
 * The area an address is in. People and settings are part of managing for those who build the
 * course; for a learner they are pages of the course of their own, without a tab.
 */
export function courseArea(rest: string, mayManage: boolean): 'learn' | 'manage' {
	const place = currentManagePlace(rest);
	if (place === null || !mayManage) return 'learn';
	return 'manage';
}
