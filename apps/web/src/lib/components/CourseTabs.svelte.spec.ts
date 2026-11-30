import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import type { CourseMemberRole } from '@teach/core';
import { currentCourseTab, visibleCourseTabs } from '#lib/courses/tabs.ts';
import { actionOfCourseRoute } from '../server/courses/route-actions.ts';
import CourseTabs from './CourseTabs.svelte';

const id = '0c9f5a8e-6f0a-4d5e-9b0e-2f6a3d9d7c11';

// The tabs come from the central guard table, as the layout of a course builds them.
const shown = async (role: CourseMemberRole, current = currentCourseTab(`/courses/${id}`, id)) => {
	const screen = await render(CourseTabs, {
		courseId: id,
		tabs: visibleCourseTabs(role, actionOfCourseRoute),
		current
	});
	return screen
		.getByRole('navigation')
		.getByRole('link')
		.elements()
		.map((link) => link.textContent?.trim());
};

describe('CourseTabs', () => {
	it('shows an owner every tab', async () => {
		expect(await shown('owner')).toEqual([
			'Overview',
			'Study',
			'Progress',
			'Skills',
			'Sources',
			'Review',
			'Mock exam',
			'People',
			'Board',
			'Statistics',
			'Settings'
		]);
	});

	it('shows an editor what an editor may open', async () => {
		const labels = await shown('editor');
		expect(labels).toContain('Sources');
		expect(labels).toContain('Review');
		expect(labels).toContain('Statistics');
	});

	it('shows a learner no tab for building the course or its statistics', async () => {
		const labels = await shown('learner');
		expect(labels).toEqual([
			'Overview',
			'Study',
			'Progress',
			'Skills',
			'Mock exam',
			'People',
			'Board',
			'Settings'
		]);
	});

	it('marks the open page and no other', async () => {
		const screen = await render(CourseTabs, {
			courseId: id,
			tabs: visibleCourseTabs('owner', actionOfCourseRoute),
			current: currentCourseTab(`/courses/${id}/review/flags`, id)
		});
		const open = screen.getByRole('link', { name: 'Review' });
		await expect.element(open).toHaveAttribute('aria-current', 'page');
		expect(
			screen
				.getByRole('navigation')
				.getByRole('link')
				.elements()
				.filter((link) => link.getAttribute('aria-current') === 'page')
		).toHaveLength(1);
		await expect.element(open).toHaveAttribute('href', `/courses/${id}/review`);
	});

	it('gives every tab an icon', async () => {
		const screen = await render(CourseTabs, {
			courseId: id,
			tabs: visibleCourseTabs('owner', actionOfCourseRoute),
			current: null
		});
		for (const link of screen.getByRole('navigation').getByRole('link').elements()) {
			expect(link.querySelector('svg')).not.toBeNull();
		}
	});
});

describe('currentCourseTab', () => {
	it.each([
		[`/courses/${id}`, 'overview'],
		[`/courses/${id}/processing`, 'sources'],
		[`/courses/${id}/sources/abc`, 'sources'],
		[`/courses/${id}/skills/map`, 'skills'],
		[`/courses/${id}/study/proof`, 'study'],
		[`/courses/${id}/mock/calibration`, 'mock'],
		[`/courses/${id}/author/items`, null]
	])('%s is %s', (path, tab) => {
		expect(currentCourseTab(path, id)).toBe(tab);
	});
});
