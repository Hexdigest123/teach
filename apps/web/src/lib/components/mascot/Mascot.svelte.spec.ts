import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import MascotHost from './testing/MascotHost.svelte';
import Illustration from './Illustration.svelte';
import Mascot from './Mascot.svelte';
import { expressions } from './mascot.ts';

describe('Mascot', () => {
	it.each(expressions)('draws the %s expression as an svg', async (expression) => {
		const screen = await render(Mascot, { expression });
		const art = screen.container.querySelector('svg g[data-expression]');
		expect(art?.getAttribute('data-expression')).toBe(expression);
	});

	it('draws four expressions that differ from each other', async () => {
		const shapes = new Set<string>();
		for (const expression of expressions) {
			const screen = await render(Mascot, { expression });
			shapes.add(screen.container.querySelector('svg')!.innerHTML.replace(/class="[^"]*"/g, ''));
			await screen.unmount();
		}
		expect(shapes.size).toBe(4);
	});

	it('is decoration, and hidden from assistive technology, until it has a label', async () => {
		const decoration = await render(Mascot, { expression: 'happy' });
		const svg = decoration.container.querySelector('svg')!;
		expect(svg.getAttribute('aria-hidden')).toBe('true');
		expect(svg.getAttribute('role')).toBeNull();
		await decoration.unmount();

		const named = await render(Mascot, { expression: 'happy', label: 'Lemma, glad' });
		await expect.element(named.getByRole('img', { name: 'Lemma, glad' })).toBeVisible();
	});

	it('is not drawn when the game elements setting is off', async () => {
		const screen = await render(Mascot, { expression: 'happy', setting: 'off' });
		expect(screen.container.querySelector('svg')).toBeNull();
	});

	it('moves only when asked to, and only at full', async () => {
		const still = await render(Mascot, {});
		expect(still.container.querySelector('svg')!.hasAttribute('data-animated')).toBe(false);
		await still.unmount();
		const calm = await render(Mascot, { animated: true, setting: 'calm' });
		expect(calm.container.querySelector('svg')!.hasAttribute('data-animated')).toBe(false);
		await calm.unmount();
		const full = await render(Mascot, { animated: true, setting: 'full' });
		expect(full.container.querySelector('svg')!.hasAttribute('data-animated')).toBe(true);
	});

	it('takes the course colour from the course around it', async () => {
		const screen = await render(Mascot, { expression: 'happy' });
		const wrapper = document.createElement('div');
		wrapper.dataset.course = 'violet';
		screen.container.append(wrapper);
		wrapper.append(screen.container.querySelector('svg')!);
		const style = getComputedStyle(wrapper);
		const violet = style.getPropertyValue('--course-violet').trim();
		expect(violet).not.toBe('');
		expect(style.getPropertyValue('--course').trim()).toBe(violet);
		// The body is painted in that colour, not in the accent that stands in without a course.
		const body = getComputedStyle(wrapper.querySelector('.body')!).fill;
		const probe = document.createElement('i');
		probe.style.color = violet;
		wrapper.append(probe);
		expect(body).toBe(getComputedStyle(probe).color);
	});
});

describe('illustrations in the states', () => {
	it('fill the slot of the empty state and the error state, hidden from assistive technology', async () => {
		const screen = await render(MascotHost, {});
		const art = screen.container.querySelectorAll('.illustration');
		expect(art).toHaveLength(2);
		for (const svg of art) {
			expect(svg.closest('[aria-hidden="true"]')).not.toBeNull();
			expect(svg.getAttribute('data-mascot')).toBe('true');
		}
		await expect.element(screen.getByRole('heading', { name: 'Nothing here' })).toBeVisible();
		expect(screen.getByRole('alert').element().textContent).toContain('Failed');
	});

	it('are neutral drawings without the character when the setting is off', async () => {
		const screen = await render(MascotHost, { setting: 'off' });
		const art = screen.container.querySelectorAll('.illustration');
		expect(art).toHaveLength(2);
		for (const svg of art) {
			expect(svg.hasAttribute('data-mascot')).toBe(false);
			expect(svg.querySelector('g[data-expression]')).toBeNull();
		}
		expect(screen.container.querySelectorAll('.mascot')).toHaveLength(0);
	});

	it('follow the setting when it changes', async () => {
		const screen = await render(MascotHost, { setting: 'full' });
		expect(screen.container.querySelectorAll('g[data-expression]').length).toBeGreaterThan(0);
		await screen.rerender({ setting: 'off' });
		expect(screen.container.querySelectorAll('g[data-expression]')).toHaveLength(0);
	});

	it('are two drawings that differ', async () => {
		const empty = await render(Illustration, { kind: 'empty' });
		const a = empty.container.querySelector('svg')!.innerHTML;
		await empty.unmount();
		const error = await render(Illustration, { kind: 'error' });
		expect(error.container.querySelector('svg')!.innerHTML).not.toBe(a);
	});
});
