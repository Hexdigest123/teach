import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import { currentLearnTab, visibleLearnTabs } from '#lib/courses/nav.ts';
import { actionOfCourseRoute } from '../server/courses/route-actions.ts';
import CourseTabs from './CourseTabs.svelte';

const id = '0c9f5a8e-6f0a-4d5e-9b0e-2f6a3d9d7c11';

const links = (screen: Awaited<ReturnType<typeof render>>) =>
	screen.getByRole('navigation').getByRole('link').elements();

describe('CourseTabs', () => {
	it('shows the five pages of learning, the path first, and nothing of building the course', async () => {
		const screen = await render(CourseTabs, {
			courseId: id,
			tabs: visibleLearnTabs('owner', actionOfCourseRoute),
			current: currentLearnTab('')
		});
		expect(links(screen).map((link) => link.textContent?.trim())).toEqual([
			'Path',
			'Practice',
			'Progress',
			'Mock exam',
			'Board'
		]);
	});

	it('marks the open page and no other, and gives every tab an icon', async () => {
		const screen = await render(CourseTabs, {
			courseId: id,
			tabs: visibleLearnTabs('learner', actionOfCourseRoute),
			current: currentLearnTab('/skills/map')
		});
		const open = screen.getByRole('link', { name: 'Progress' });
		await expect.element(open).toHaveAttribute('aria-current', 'page');
		await expect.element(open).toHaveAttribute('href', `/courses/${id}/progress`);
		expect(
			links(screen).filter((link) => link.getAttribute('aria-current') === 'page')
		).toHaveLength(1);
		for (const link of links(screen)) expect(link.querySelector('svg')).not.toBeNull();
	});

	it('opens the path at the home of the course and marks the practice hub on its page', async () => {
		const screen = await render(CourseTabs, {
			courseId: id,
			tabs: visibleLearnTabs('learner', actionOfCourseRoute),
			current: currentLearnTab('/practice')
		});
		await expect
			.element(screen.getByRole('link', { name: 'Path' }))
			.toHaveAttribute('href', `/courses/${id}`);
		const practice = screen.getByRole('link', { name: 'Practice' });
		await expect.element(practice).toHaveAttribute('href', `/courses/${id}/practice`);
		await expect.element(practice).toHaveAttribute('aria-current', 'page');
	});
});
