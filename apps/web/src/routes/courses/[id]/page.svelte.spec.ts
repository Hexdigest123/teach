import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import type { PathNodeState } from '@teach/core';
import type { PathNodeView, PathUnitView, PathView } from '#lib/components/path/types.ts';
import Page from './+page.svelte';

// Data of the course home for the tests of the page: a path of three units of three skills each,
// with the lessons in the states that a test asks for.

const parts = ['intro', 'practice-1', 'practice-2', 'check'] as const;

/** The lessons of a unit in path order: four per skill, the chest after the middle skill, the review last. */
function unitNodes(unitId: string, skills: string[], state: (index: number) => PathNodeState) {
	const nodes: Omit<PathNodeView, 'state'>[] = [];
	const middle = Math.floor((skills.length - 1) / 2);
	skills.forEach((skill, index) => {
		for (const part of parts) {
			nodes.push({
				key: `skill:${skill}:${part}`,
				kind: part.startsWith('practice') ? 'practice' : (part as 'intro' | 'check'),
				unitId,
				skillId: skill,
				lesson: part === 'practice-1' ? 1 : part === 'practice-2' ? 2 : null,
				label: `Skill ${skill}`
			});
		}
		if (index === middle) {
			nodes.push({
				key: `unit:${unitId}:chest`,
				kind: 'chest',
				unitId,
				skillId: null,
				lesson: null,
				label: `Unit ${unitId}`
			});
		}
	});
	nodes.push({
		key: `unit:${unitId}:review`,
		kind: 'review',
		unitId,
		skillId: null,
		lesson: null,
		label: `Unit ${unitId}`
	});
	return nodes.map((node, index) => ({ ...node, state: state(index) }));
}

/**
 * A path where the first `done` lessons are passed and the next is current; with `preparing`
 * every lesson is in preparation, with `done` past the end every lesson is passed.
 */
function homePath(options: { done: number; preparing?: boolean }): PathView {
	let seen = 0;
	let current: string | null = null;
	const units: PathUnitView[] = [1, 2, 3].map((position) => {
		const id = `u${position}`;
		const skills = [1, 2, 3].map((n) => `${position}${n}`);
		const nodes = unitNodes(id, skills, () => 'locked').map((node) => {
			const index = seen++;
			let state: PathNodeState = 'locked';
			if (options.preparing) state = 'preparing';
			else if (index < options.done) state = 'done';
			else if (index === options.done) state = 'current';
			if (state === 'current') current = node.key;
			return { ...node, state };
		});
		const states = nodes.map((node) => node.state);
		return {
			id,
			position,
			title: `Unit ${position}`,
			summary: position === 2 ? 'The second unit, with a summary.' : null,
			skillIds: skills,
			state: states.every((state) => state === 'done')
				? 'done'
				: states.includes('current')
					? 'current'
					: 'locked',
			testOut: states.every((state) => state === 'locked'),
			nodes
		};
	});
	return { courseId: 'c1', units, current };
}

/** The data of the home page, as the layout and the load give it. */
function homeData(path: PathView, extra: Record<string, unknown> = {}) {
	const nodes = path.units.flatMap((unit) => unit.nodes).filter((n) => n.state !== 'preparing');
	return {
		course: { id: 'c1', title: 'Analysis', subject: null, status: 'active' },
		courseRole: 'learner',
		courseAccent: null,
		courseExam: { date: '2027-02-10', daysRemaining: 71 },
		courseNav: { learn: [], manage: [], mayManage: false },
		path,
		notice: null,
		progress: { done: nodes.filter((n) => n.state === 'done').length, total: nodes.length },
		dueCount: 3,
		streak: { days: 4, litToday: true },
		processing: null,
		mayProcess: false,
		opened: null,
		...extra
	};
}

const show = (data: ReturnType<typeof homeData>) => render(Page, { data } as never);

describe('the course home', () => {
	it('shows the path with the current lesson to start, and the panel and strip beside it', async () => {
		const screen = await show(homeData(homePath({ done: 5 })));
		const start = screen.getByRole('button', { name: /Skill 12/ }).first();
		await expect.element(start).toBeInTheDocument();
		const form = screen.container.querySelector('[data-current] form');
		expect(form?.getAttribute('action')).toBe('/courses/c1/study?/start');
		// Panel and strip are both drawn; the width of the screen shows one of them.
		const practice = screen.container.querySelectorAll('a[href="/courses/c1/practice"]');
		expect(practice.length).toBe(2);
		expect(screen.container.querySelector('[data-notice]')).toBeNull();
	});

	it('says that the lessons are being prepared, with the processing for those who build it', async () => {
		const path = homePath({ done: 0, preparing: true });
		const learner = await show(homeData(path, { notice: 'preparing' }));
		await expect.element(learner.getByText('Lessons are being prepared')).toBeVisible();
		expect(learner.container.querySelector('a[href="/courses/c1/processing"]')).toBeNull();
		await learner.unmount();
		const owner = await show(homeData(path, { notice: 'preparing', mayProcess: true }));
		await expect
			.element(owner.getByRole('link', { name: 'See the processing' }))
			.toHaveAttribute('href', '/courses/c1/processing');
	});

	it('says that the course is complete and leads to the practice hub', async () => {
		const screen = await show(homeData(homePath({ done: 1000 }), { notice: 'complete' }));
		await expect.element(screen.getByText('Course complete')).toBeVisible();
		await expect
			.element(screen.getByRole('link', { name: 'Go to practice' }))
			.toHaveAttribute('href', '/courses/c1/practice');
	});

	it('shows the empty state for a course without skills', async () => {
		const screen = await show(homeData({ courseId: 'c1', units: [], current: null }));
		await expect.element(screen.getByText('Nothing to study yet')).toBeVisible();
		expect(screen.container.querySelector('[data-path-side]')).toBeNull();
		expect(screen.container.querySelector('.path')).toBeNull();
	});
});
