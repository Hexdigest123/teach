import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PathNodeState } from '@teach/core';
import PathStyleguide from '../../../routes/styleguide/PathStyleguide.svelte';
import PathNode from './PathNode.svelte';
import PathSidePanel from './PathSidePanel.svelte';
import PathTrail from './PathTrail.svelte';
import GameHost from './testing/GameHost.svelte';
import type { PathNodeView, PathView } from './types.ts';

const node = (
	kind: PathNodeView['kind'],
	state: PathNodeState,
	extra: Partial<PathNodeView> = {}
): PathNodeView => ({
	key: `skill:s1:${kind}`,
	kind,
	unitId: 'u1',
	skillId: kind === 'chest' || kind === 'review' ? null : 's1',
	lesson: kind === 'practice' ? 1 : null,
	state,
	label: kind === 'chest' || kind === 'review' ? 'Basics' : 'Fractions',
	...extra
});

const path: PathView = {
	courseId: 'c1',
	current: 'skill:s1:practice-1',
	units: [
		{
			id: 'u1',
			position: 1,
			title: 'Basics',
			summary: null,
			skillIds: ['s1'],
			state: 'current',
			testOut: false,
			nodes: [
				node('intro', 'done', { key: 'skill:s1:intro' }),
				node('practice', 'current', { key: 'skill:s1:practice-1' }),
				node('practice', 'locked', { key: 'skill:s1:practice-2', lesson: 2 }),
				node('check', 'preparing', { key: 'skill:s1:check' }),
				node('chest', 'locked', { key: 'unit:u1:chest' }),
				node('review', 'locked', { key: 'unit:u1:review' })
			]
		},
		{
			id: 'u2',
			position: 2,
			title: 'Equations',
			summary: 'Solving for one unknown.',
			skillIds: ['s2'],
			state: 'locked',
			testOut: true,
			nodes: [node('intro', 'locked', { key: 'skill:s2:intro', unitId: 'u2', label: 'Linear' })]
		},
		{
			id: 'u3',
			position: 3,
			title: 'Systems',
			summary: null,
			skillIds: ['s3'],
			state: 'locked',
			testOut: false,
			nodes: [node('intro', 'locked', { key: 'skill:s3:intro', unitId: 'u3', label: 'Systems' })]
		}
	]
};

const trail = {
	path,
	startAction: '/courses/c1/study?/start',
	testOutAction: '/courses/c1/study?/start'
};

afterEach(() => {
	vi.restoreAllMocks();
});

describe('PathTrail', () => {
	it('names every node by kind, label and state', async () => {
		const screen = await render(PathTrail, { ...trail, scrollOnMount: false });
		await expect
			.element(screen.getByRole('button', { name: 'Introduction: Fractions, passed' }))
			.toBeVisible();
		await expect
			.element(screen.getByRole('button', { name: 'Practice 1: Fractions, start' }))
			.toBeVisible();
		await expect
			.element(screen.getByRole('img', { name: 'Practice 2: Fractions, locked' }))
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole('img', { name: 'Check: Fractions, in preparation' }))
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole('img', { name: 'Chest: Basics, locked' }))
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole('img', { name: 'Review: Basics, locked' }))
			.toBeInTheDocument();
	});

	it('posts the key of a passed or the current node to the start action', async () => {
		const screen = await render(PathTrail, { ...trail, scrollOnMount: false });
		for (const key of ['skill:s1:intro', 'skill:s1:practice-1']) {
			const button = screen.container.querySelector(`button[data-node-key="${key}"]`)!;
			const form = button.closest('form')!;
			expect(form.method).toBe('post');
			expect(form.getAttribute('action')).toBe(trail.startAction);
			expect(Object.fromEntries(new FormData(form))).toEqual({ kind: 'node', node: key });
		}
		// Locked and preparing nodes are not buttons and sit in no form.
		expect(screen.container.querySelectorAll('form button[data-node-key]')).toHaveLength(2);
	});

	it('offers "Jump here?" only on a locked unit that may be tested out of', async () => {
		const screen = await render(PathTrail, { ...trail, scrollOnMount: false });
		const jumps = screen.container.querySelectorAll('input[name="kind"][value="test-out"]');
		expect(jumps).toHaveLength(1);
		const form = jumps[0].closest('form')!;
		expect(Object.fromEntries(new FormData(form))).toEqual({ kind: 'test-out', unit: 'u2' });
		await expect.element(screen.getByRole('button', { name: 'Jump here? Unit 2' })).toBeVisible();
	});

	it('keeps the tab order of the path', async () => {
		const screen = await render(PathTrail, { ...trail, scrollOnMount: false });
		const names = [...screen.container.querySelectorAll('button')].map(
			(button) => button.getAttribute('aria-label') ?? button.textContent?.trim()
		);
		expect(names).toEqual([
			'Introduction: Fractions, passed',
			'Practice 1: Fractions, start',
			'Jump here? Unit 2'
		]);
	});

	it('shows the bubble on the current node only, with the word for its kind', async () => {
		const screen = await render(PathTrail, { ...trail, scrollOnMount: false });
		const bubbles = screen.container.querySelectorAll('.bubble');
		expect([...bubbles].map((bubble) => bubble.textContent)).toEqual(['Start']);
		await screen.unmount();

		for (const [kind, word] of [
			['chest', 'Open'],
			['review', 'Review'],
			['intro', 'Start']
		] as const) {
			const one = await render(PathNode, { node: node(kind, 'current'), action: '/start' });
			expect(one.container.querySelector('.bubble')?.textContent).toBe(word);
			await one.unmount();
		}
		const done = await render(PathNode, { node: node('practice', 'done'), action: '/start' });
		expect(done.container.querySelector('.bubble')).toBeNull();
	});

	it('scrolls the current node to the middle of the screen when it appears', async () => {
		const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
		await render(GameHost, { component: PathTrail as never, args: trail });
		expect(scroll).toHaveBeenCalledTimes(1);
		expect((scroll.mock.contexts[0] as Element).getAttribute('data-node-key')).toBe(path.current);
		expect(scroll.mock.calls[0][0]).toMatchObject({ block: 'center' });
	});

	it('does not glide there with reduced motion', async () => {
		const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
		await render(GameHost, { component: PathTrail as never, args: trail, motion: 'reduced' });
		expect(scroll.mock.calls[0][0]).toEqual({ block: 'center', behavior: 'instant' });
	});

	it('moves the ring only with the game elements at full', async () => {
		const full = await render(GameHost, {
			component: PathTrail as never,
			args: { ...trail, scrollOnMount: false }
		});
		expect(
			full.container.querySelector('[data-kind][data-state="current"]')?.hasAttribute('data-moving')
		).toBe(true);
		await full.unmount();
		const calm = await render(GameHost, {
			component: PathTrail as never,
			args: { ...trail, scrollOnMount: false },
			setting: 'calm'
		});
		expect(
			calm.container.querySelector('[data-kind][data-state="current"]')?.hasAttribute('data-moving')
		).toBe(false);
	});

	it('marks the node to celebrate', async () => {
		const screen = await render(PathTrail, {
			...trail,
			scrollOnMount: false,
			highlight: 'skill:s1:intro'
		});
		const marked = screen.container.querySelectorAll('[data-highlight]');
		expect(marked).toHaveLength(1);
		expect(marked[0].querySelector('[data-node-key]')?.getAttribute('data-node-key')).toBe(
			'skill:s1:intro'
		);
	});
});

describe('PathSidePanel', () => {
	const panel = {
		streak: { days: 3, litToday: true },
		exam: { date: '2027-02-15', daysRemaining: 12 },
		progress: { done: 5, total: 20 },
		practiceHref: '/courses/c1/practice',
		dueCount: 4
	};

	it('shows streak, exam, progress and the way to practice', async () => {
		const screen = await render(PathSidePanel, panel);
		await expect.element(screen.getByRole('region', { name: 'Your course' })).toBeVisible();
		await expect.element(screen.getByText('3 days')).toBeVisible();
		await expect.element(screen.getByText('in 12 days')).toBeVisible();
		const bar = screen.getByRole('progressbar', { name: 'Lessons passed' });
		await expect.element(bar).toHaveAttribute('aria-valuenow', '5');
		await expect.element(bar).toHaveAttribute('aria-valuemax', '20');
		await expect.element(screen.getByText('4 skills due')).toBeVisible();
		await expect
			.element(screen.getByRole('link', { name: 'Practise' }))
			.toHaveAttribute('href', panel.practiceHref);
	});

	it('leaves the streak out with the game elements off', async () => {
		const screen = await render(GameHost, {
			component: PathSidePanel as never,
			args: panel,
			setting: 'off'
		});
		expect(screen.container.querySelector('[data-item="streak"]')).toBeNull();
		expect(screen.container.querySelector('[data-item="exam"]')).not.toBeNull();
	});
});

describe('the lesson path on the style guide', () => {
	it.each([390, 700, 1000, 1440, 1920])('fits a screen %i pixels wide', async (width) => {
		await page.viewport(width, 900);
		const screen = await render(PathStyleguide);
		for (const kind of ['intro', 'practice', 'check', 'chest', 'review'])
			for (const state of ['done', 'current', 'locked', 'preparing'])
				expect(
					screen.container.querySelector(`[data-kind="${kind}"][data-state="${state}"]`)
				).not.toBeNull();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
	});
});
