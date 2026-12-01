import { describe, expect, it } from 'vitest';
import { actionOfCourseRoute } from '#lib/server/courses/route-actions.ts';
import {
	courseArea,
	courseRest,
	currentLearnTab,
	currentManagePlace,
	manageGroups,
	mayManageCourse,
	visibleLearnTabs,
	visibleManageGroups
} from './nav.ts';
import { isSessionScreen } from './session-route.ts';

const id = '0c9f5a8e-6f0a-4d5e-9b0e-2f6a3d9d7c11';

describe('the learning bar', () => {
	it('has the same five tabs for every role', () => {
		for (const role of ['owner', 'editor', 'learner'] as const) {
			expect(visibleLearnTabs(role, actionOfCourseRoute)).toEqual([
				'path',
				'practice',
				'progress',
				'mock',
				'board'
			]);
		}
	});

	it.each([
		['', 'path'],
		['/practice', 'practice'],
		['/study/summary', 'path'],
		['/skills', 'progress'],
		['/progress', 'progress'],
		['/skills/map', 'progress'],
		['/mock', 'mock'],
		['/board', 'board'],
		['/members', null]
	])('%s belongs to %s', (rest, tab) => {
		expect(currentLearnTab(rest)).toBe(tab);
	});

	it('keeps the bar on the home and the practice hub, and hides it in a session', () => {
		expect(isSessionScreen('/courses/[id]/practice', {})).toBe(false);
		expect(isSessionScreen('/courses/[id]', {})).toBe(false);
		expect(isSessionScreen('/courses/[id]/study', {})).toBe(true);
	});
});

describe('the manage area', () => {
	it('is for the people who build the course', () => {
		expect(mayManageCourse('owner')).toBe(true);
		expect(mayManageCourse('editor')).toBe(true);
		expect(mayManageCourse('learner')).toBe(false);
		expect(visibleManageGroups('learner', actionOfCourseRoute)).toEqual([]);
	});

	it('shows an owner every group, and an editor the groups an editor may open', () => {
		const keys = (role: 'owner' | 'editor') =>
			visibleManageGroups(role, actionOfCourseRoute).map((group) => group.key);
		expect(keys('owner')).toEqual([
			'sources',
			'content',
			'authoring',
			'people',
			'statistics',
			'settings'
		]);
		expect(keys('editor')).toContain('sources');
		expect(keys('editor')).toContain('statistics');
	});

	it('leads every entry to a route of the guard table', () => {
		for (const group of Object.values(manageGroups)) {
			for (const entry of group.entries) {
				expect(actionOfCourseRoute(entry.route), entry.route).toBeDefined();
			}
		}
	});

	it.each([
		['/sources/abc', 'sources', 0],
		['/files/abc', 'sources', 0],
		['/processing', 'sources', 1],
		['/review', 'content', 0],
		['/review/flags/xyz', 'content', 4],
		['/mock/calibration', 'content', 7],
		['/author', 'authoring', 0],
		['/author/items/new', 'authoring', 1],
		['/members', 'people', 0],
		['/settings', 'settings', 0]
	])('%s is in %s, entry %i', (rest, group, entry) => {
		expect(currentManagePlace(rest)).toEqual({ group, entry });
	});

	it('keeps the learning pages, and for a learner people and settings, out of it', () => {
		expect(currentManagePlace('/mock')).toBeNull();
		expect(currentManagePlace('/mock/abc')).toBeNull();
		expect(courseArea('/settings', true)).toBe('manage');
		expect(courseArea('/settings', false)).toBe('learn');
		expect(courseArea('/progress', true)).toBe('learn');
	});

	it('reads the address below the course', () => {
		expect(courseRest(`/courses/${id}/`, id)).toBe('');
		expect(courseRest(`/courses/${id}/review/flags`, id)).toBe('/review/flags');
	});
});
