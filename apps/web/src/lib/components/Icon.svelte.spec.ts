import { render } from 'vitest-browser-svelte';
import { describe, expect, it } from 'vitest';
import Icon from './Icon.svelte';
import { iconNames } from './icons.ts';

describe('Icon', () => {
	it('is decoration without a label: hidden from assistive technology', async () => {
		const screen = await render(Icon, { name: 'mail' });
		const svg = screen.container.querySelector('svg');
		expect(svg?.getAttribute('aria-hidden')).toBe('true');
		expect(svg?.getAttribute('role')).toBeNull();
		expect(svg?.getAttribute('aria-label')).toBeNull();
	});

	it('is an image with a name when it has a label', async () => {
		const screen = await render(Icon, { name: 'warning', label: 'Warning' });
		await expect.element(screen.getByRole('img', { name: 'Warning' })).toBeVisible();
		expect(screen.container.querySelector('svg')?.getAttribute('aria-hidden')).toBeNull();
	});

	it.each(['sm', 'md', 'lg', 'xl'] as const)('draws the size %s from the tokens', async (size) => {
		const screen = await render(Icon, { name: 'check', size });
		const svg = screen.container.querySelector('svg');
		expect(svg).not.toBeNull();
		const width = getComputedStyle(svg!).width;
		const token = getComputedStyle(document.documentElement).getPropertyValue(
			`--icon-size-${size}`
		);
		// The token is in rem; the computed width is in pixels.
		const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
		expect(parseFloat(width)).toBeCloseTo(parseFloat(token) * rem, 1);
	});

	it('draws the same stroke at every size', async () => {
		const small = await render(Icon, { name: 'check', size: 'sm' });
		const large = await render(Icon, { name: 'check', size: 'lg' });
		const stroke = (container: Element) =>
			getComputedStyle(container.querySelector('svg')!).strokeWidth;
		expect(stroke(small.container)).toBe('2px');
		expect(stroke(large.container)).toBe('2px');
	});

	it('draws every name of the registry', async () => {
		for (const name of iconNames) {
			const screen = await render(Icon, { name });
			expect(
				screen.container.querySelectorAll('svg path, svg circle, svg rect, svg line, svg polyline')
					.length,
				name
			).toBeGreaterThan(0);
		}
	});

	it('keeps the classes it is given', async () => {
		const screen = await render(Icon, { name: 'mail', class: 'text-accent-text' });
		expect(screen.container.querySelector('svg')?.classList.contains('text-accent-text')).toBe(
			true
		);
	});
});
